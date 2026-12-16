import type { FastifyInstance } from "fastify";
import type { Pool } from "@crm/db";
import { z } from "zod";

const settingsSchema = z
  .object({
    name: z.string().min(1).max(120),
    segobPermit: z.string().max(120).nullable(),
    defaultTimezone: z.string(),
    consentMode: z.enum(["opt_in", "opt_out"]),
    sendWindow: z.object({
      startHour: z.number().int().min(0).max(23),
      endHour: z.number().int().min(1).max(24),
      days: z.array(z.number().int().min(1).max(7)).min(1),
    }),
    pausedChannels: z.array(z.string()),
    sendLimits: z.object({
      minIntervalSeconds: z.number().int().nonnegative(),
      player: z.array(z.object({ channel: z.string(), windowSeconds: z.number().int().positive(), max: z.number().int().positive() })),
      global: z.array(z.object({ channel: z.string(), windowSeconds: z.number().int().positive(), max: z.number().int().positive() })),
    }),
    footerLong: z.string().max(1000).nullable(),
    footerShort: z.string().max(300).nullable(),
  })
  .partial();

const SELECT = `SELECT id, name, segob_permit AS "segobPermit", default_timezone AS "defaultTimezone", consent_mode AS "consentMode",
  send_window AS "sendWindow", paused_channels AS "pausedChannels", send_limits AS "sendLimits",
  footer_long AS "footerLong", footer_short AS "footerShort" FROM brands`;

const COLUMNS: Record<string, string> = {
  name: "name",
  segobPermit: "segob_permit",
  defaultTimezone: "default_timezone",
  consentMode: "consent_mode",
  sendWindow: "send_window",
  pausedChannels: "paused_channels",
  sendLimits: "send_limits",
  footerLong: "footer_long",
  footerShort: "footer_short",
};

export function brandRoutes(app: FastifyInstance, deps: { pool: Pool }) {
  const { pool } = deps;

  app.get("/brands", async () => (await pool.query(`${SELECT} ORDER BY name`)).rows);

  app.get<{ Params: { brand: string } }>("/brands/:brand", async (req, reply) => {
    const r = await pool.query(`${SELECT} WHERE id = $1`, [req.params.brand]);
    return r.rows[0] ?? reply.code(404).send({ error: "not_found" });
  });

  app.patch<{ Params: { brand: string } }>("/brands/:brand", async (req, reply) => {
    const body = settingsSchema.parse(req.body);
    const entries = Object.entries(body).filter(([, v]) => v !== undefined);
    if (!entries.length) return reply.code(400).send({ error: "empty_update" });
    const sets = entries.map(([k], i) => `${COLUMNS[k]} = $${i + 2}`);
    const values = entries.map(([, v]) => (typeof v === "object" && v !== null && !Array.isArray(v) ? JSON.stringify(v) : v));
    const r = await pool.query(`UPDATE brands SET ${sets.join(", ")} WHERE id = $1`, [req.params.brand, ...values]);
    if (!r.rowCount) return reply.code(404).send({ error: "not_found" });
    return (await pool.query(`${SELECT} WHERE id = $1`, [req.params.brand])).rows[0];
  });

  /** Delivery overview for the dashboard: outcomes and block reasons in the last N days. */
  app.get<{ Params: { brand: string }; Querystring: { days?: string } }>("/brands/:brand/messages/summary", async (req) => {
    const days = Math.min(Number(req.query.days ?? 7), 90);
    const [byStatus, byReason] = await Promise.all([
      pool.query(
        `SELECT channel, status, count(*)::int AS n FROM messages
          WHERE brand_id = $1 AND created_at > now() - make_interval(days => $2) GROUP BY 1, 2 ORDER BY 1, 2`,
        [req.params.brand, days],
      ),
      pool.query(
        `SELECT reason, count(*)::int AS n FROM messages, unnest(block_reasons) AS reason
          WHERE brand_id = $1 AND created_at > now() - make_interval(days => $2) GROUP BY 1 ORDER BY 2 DESC`,
        [req.params.brand, days],
      ),
    ]);
    return { days, byStatus: byStatus.rows, byReason: byReason.rows };
  });
}
