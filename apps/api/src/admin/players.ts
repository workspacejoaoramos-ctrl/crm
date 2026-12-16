import type { FastifyInstance } from "fastify";
import type { Pool } from "@crm/db";

/** Player lookup for the back office. PII (email, phone) is masked here on purpose. */
export function playerRoutes(app: FastifyInstance, deps: { pool: Pool }) {
  const { pool } = deps;

  app.get<{ Params: { brand: string }; Querystring: { q?: string; limit?: string } }>("/brands/:brand/players", async (req) => {
    const q = req.query.q?.trim();
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const { rows } = await pool.query(
      `SELECT p.id, p.external_id AS "externalId", p.country, p.timezone, p.rg_status AS "rgStatus",
              p.deposit_count AS "depositCount", p.deposit_total AS "depositTotal", p.last_login_at AS "lastLoginAt",
              p.registered_at AS "registeredAt", p.tags
         FROM players p
        WHERE p.brand_id = $1 AND ($2::text IS NULL OR p.external_id ILIKE $2 || '%')
        ORDER BY p.last_event_at DESC NULLS LAST LIMIT $3`,
      [req.params.brand, q || null, limit],
    );
    return rows;
  });

  app.get<{ Params: { brand: string; externalId: string } }>("/brands/:brand/players/:externalId", async (req, reply) => {
    const p = (
      await pool.query(
        `SELECT p.*, c.email, c.email_status, c.phone, c.phone_status
           FROM players p LEFT JOIN player_contacts c ON c.player_id = p.id
          WHERE p.brand_id = $1 AND p.external_id = $2`,
        [req.params.brand, req.params.externalId],
      )
    ).rows[0];
    if (!p) return reply.code(404).send({ error: "not_found" });
    const [consents, segments, messages] = await Promise.all([
      pool.query(`SELECT channel, granted, source, changed_at AS "changedAt" FROM player_consents WHERE player_id = $1`, [p.id]),
      pool.query(
        `SELECT s.id, s.name, m.joined_at AS "joinedAt" FROM segment_members m JOIN segments s ON s.id = m.segment_id
          WHERE m.player_id = $1 AND s.archived_at IS NULL ORDER BY s.name`,
        [p.id],
      ),
      pool.query(
        `SELECT id, channel, category, status, block_reasons AS "blockReasons", send_after AS "sendAfter",
                created_at AS "createdAt", sent_at AS "sentAt", request->'content'->>'subject' AS subject, request->'source' AS source
           FROM messages WHERE brand_id = $1 AND player_external_id = $2 ORDER BY id DESC LIMIT 50`,
        [req.params.brand, req.params.externalId],
      ),
    ]);
    return {
      id: p.id,
      externalId: p.external_id,
      country: p.country,
      locale: p.locale,
      timezone: p.timezone,
      tags: p.tags,
      attributes: p.attributes,
      rg: { status: p.rg_status, until: p.rg_until },
      contacts: {
        email: mask(p.email, "email"),
        emailStatus: p.email_status,
        phone: mask(p.phone, "phone"),
        phoneStatus: p.phone_status,
      },
      stats: {
        registeredAt: p.registered_at,
        lastLoginAt: p.last_login_at,
        depositCount: p.deposit_count,
        depositTotal: Number(p.deposit_total),
        firstDepositAt: p.first_deposit_at,
        lastDepositAt: p.last_deposit_at,
        withdrawalTotal: Number(p.withdrawal_total),
        betCount: p.bet_count,
        betTotal: Number(p.bet_total),
        winTotal: Number(p.win_total),
        lastBetAt: p.last_bet_at,
      },
      consents: consents.rows,
      segments: segments.rows,
      messages: messages.rows,
    };
  });
}

function mask(v: string | null, kind: "email" | "phone"): string | null {
  if (!v) return null;
  if (kind === "email") {
    const [user, domain] = v.split("@");
    return `${user!.slice(0, 2)}***@${domain}`;
  }
  return `${v.slice(0, 4)}******${v.slice(-2)}`;
}
