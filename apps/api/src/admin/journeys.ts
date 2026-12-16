import type { FastifyInstance } from "fastify";
import type { Client } from "@temporalio/client";
import { withTransaction, type Pool } from "@crm/db";
import { NODE_CATALOG, isTrigger, journeySettingsSchema, validateJourney } from "@crm/journeys";
import { pauseJourneySchedule, upsertJourneySchedule } from "@crm/journeys/schedules";
import { z } from "zod";

const draftBody = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).default(""),
  graph: z.unknown().optional(),
  settings: z.unknown().optional(),
});

export function journeyRoutes(app: FastifyInstance, deps: { pool: Pool; temporal: Client | null }) {
  const { pool } = deps;

  app.get("/journey-nodes", async () => NODE_CATALOG);

  app.get<{ Params: { brand: string } }>("/brands/:brand/journeys", async (req) => {
    const { rows } = await pool.query(
      `SELECT j.id, j.name, j.description, j.status, j.updated_at AS "updatedAt", v.version AS "activeVersion",
              j.created_at AS "createdAt",
              (SELECT n->>'type' FROM jsonb_array_elements(j.draft->'nodes') n WHERE n->>'type' LIKE 'trigger_%' LIMIT 1) AS "triggerType",
              (SELECT n->'config' FROM jsonb_array_elements(j.draft->'nodes') n WHERE n->>'type' LIKE 'trigger_%' LIMIT 1) AS "triggerConfig",
              (SELECT COALESCE(sum((b->>'percent')::numeric), 0)::float FROM jsonb_array_elements(j.draft->'nodes') n,
                      jsonb_array_elements(CASE WHEN n->>'type' = 'split' THEN n->'config'->'branches' ELSE '[]'::jsonb END) b
                WHERE (b->>'control')::boolean IS TRUE) AS "controlPercent",
              (SELECT count(*)::int FROM journey_runs r WHERE r.journey_id = j.id AND r.entered_at > now() - interval '7 days') AS "entered7d",
              (SELECT count(*)::int FROM journey_runs r WHERE r.journey_id = j.id AND r.entered_at > now() - interval '7 days' AND r.converted_at IS NOT NULL) AS "converted7d",
              (SELECT count(*)::int FROM journey_runs r WHERE r.journey_id = j.id) AS "entered",
              (SELECT count(*)::int FROM journey_runs r WHERE r.journey_id = j.id AND r.status = 'running') AS "running",
              (SELECT count(*)::int FROM journey_runs r WHERE r.journey_id = j.id AND r.converted_at IS NOT NULL) AS "converted"
         FROM journeys j LEFT JOIN journey_versions v ON v.id = j.active_version_id
        WHERE j.brand_id = $1 AND j.status <> 'archived' ORDER BY j.updated_at DESC`,
      [req.params.brand],
    );
    return rows;
  });

  app.get<{ Params: { brand: string; id: string } }>("/brands/:brand/journeys/:id", async (req, reply) => {
    const j = (
      await pool.query(
        `SELECT j.id, j.name, j.description, j.status, j.draft AS graph, j.settings, j.active_version_id AS "activeVersionId", v.version AS "activeVersion", j.created_at AS "createdAt"
           FROM journeys j LEFT JOIN journey_versions v ON v.id = j.active_version_id WHERE j.brand_id = $1 AND j.id = $2`,
        [req.params.brand, req.params.id],
      )
    ).rows[0];
    return j ?? reply.code(404).send({ error: "not_found" });
  });

  app.post<{ Params: { brand: string } }>("/brands/:brand/journeys", async (req, reply) => {
    const body = draftBody.parse(req.body);
    const settings = journeySettingsSchema.parse(body.settings ?? {});
    const { rows } = await pool.query(
      `INSERT INTO journeys (brand_id, name, description, draft, settings) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [req.params.brand, body.name, body.description, JSON.stringify(body.graph ?? { nodes: [], edges: [] }), JSON.stringify(settings)],
    );
    return reply.code(201).send({ id: rows[0].id });
  });

  /** Saves the draft. Drafts may be invalid; only publishing requires a valid journey. */
  app.put<{ Params: { brand: string; id: string } }>("/brands/:brand/journeys/:id", async (req, reply) => {
    const body = draftBody.parse(req.body);
    const settings = journeySettingsSchema.parse(body.settings ?? {});
    const r = await pool.query(
      `UPDATE journeys SET name = $3, description = $4, draft = COALESCE($5, draft), settings = $6, updated_at = now()
        WHERE brand_id = $1 AND id = $2 AND status <> 'archived'`,
      [req.params.brand, req.params.id, body.name, body.description, body.graph ? JSON.stringify(body.graph) : null, JSON.stringify(settings)],
    );
    if (!r.rowCount) return reply.code(404).send({ error: "not_found" });
    return { ok: true };
  });

  app.post("/journeys/validate", async (req) => {
    const { graph } = z.object({ graph: z.unknown() }).parse(req.body);
    return { issues: validateJourney(graph).issues };
  });

  /** Publishes the current draft as a new immutable version and activates the journey. */
  app.post<{ Params: { brand: string; id: string } }>("/brands/:brand/journeys/:id/publish", async (req, reply) => {
    const j = (
      await pool.query(`SELECT j.id, j.draft, j.settings, b.default_timezone FROM journeys j JOIN brands b ON b.id = j.brand_id WHERE j.brand_id = $1 AND j.id = $2`, [
        req.params.brand,
        req.params.id,
      ])
    ).rows[0];
    if (!j) return reply.code(404).send({ error: "not_found" });
    const { graph, issues } = validateJourney(j.draft);
    if (issues.some((i) => i.severity === "error")) return reply.code(422).send({ error: "invalid_journey", issues });
    const settings = journeySettingsSchema.parse(j.settings);

    const trigger = graph.nodes.find((n) => isTrigger(n.type))!;
    if (trigger.type === "trigger_schedule" && !deps.temporal) {
      return reply.code(503).send({ error: "temporal_unavailable" });
    }

    const version = await withTransaction(pool, async (db) => {
      const next = (await db.query(`SELECT COALESCE(max(version), 0) + 1 AS v FROM journey_versions WHERE journey_id = $1`, [j.id])).rows[0].v;
      const v = (
        await db.query(`INSERT INTO journey_versions (journey_id, version, graph, settings) VALUES ($1, $2, $3, $4) RETURNING id, version`, [
          j.id,
          next,
          JSON.stringify(graph),
          JSON.stringify(settings),
        ])
      ).rows[0];
      await db.query(`UPDATE journeys SET active_version_id = $2, status = 'active', updated_at = now() WHERE id = $1`, [j.id, v.id]);
      return v;
    });

    if (trigger.type === "trigger_schedule") {
      await upsertJourneySchedule(deps.temporal!, j.id, String(trigger.config.cron), j.default_timezone);
    }
    return { versionId: version.id, version: version.version, issues };
  });

  app.post<{ Params: { brand: string; id: string }; Body: { status: "active" | "paused" | "archived" } }>(
    "/brands/:brand/journeys/:id/status",
    async (req, reply) => {
      const { status } = z.object({ status: z.enum(["active", "paused", "archived"]) }).parse(req.body);
      const r = await pool.query(
        `UPDATE journeys SET status = $3, updated_at = now() WHERE brand_id = $1 AND id = $2 AND active_version_id IS NOT NULL RETURNING id`,
        [req.params.brand, req.params.id, status],
      );
      if (!r.rowCount) return reply.code(404).send({ error: "not_found_or_never_published" });
      if (deps.temporal) await pauseJourneySchedule(deps.temporal, Number(req.params.id), status !== "active");
      return { status };
    },
  );

  /** Live counters per node of a version, plus conversions per split variant (A/B and control). */
  app.get<{ Params: { brand: string; id: string }; Querystring: { versionId?: string } }>("/brands/:brand/journeys/:id/stats", async (req, reply) => {
    const j = (await pool.query(`SELECT active_version_id FROM journeys WHERE brand_id = $1 AND id = $2`, [req.params.brand, req.params.id])).rows[0];
    if (!j) return reply.code(404).send({ error: "not_found" });
    const versionId = Number(req.query.versionId ?? j.active_version_id);
    if (!versionId) return { versionId: null, nodes: {}, variants: [], totals: { entered: 0, running: 0, completed: 0, converted: 0 } };
    const [counts, waiting, variants, totals] = await Promise.all([
      pool.query(`SELECT node_id, port, count::int FROM journey_node_stats WHERE version_id = $1`, [versionId]),
      pool.query(`SELECT current_node, count(*)::int AS n FROM journey_runs WHERE version_id = $1 AND status = 'running' AND current_node IS NOT NULL GROUP BY 1`, [versionId]),
      pool.query(
        `SELECT variant, count(*)::int AS entered, count(converted_at)::int AS converted FROM journey_runs
          WHERE journey_id = $1 AND variant IS NOT NULL GROUP BY 1 ORDER BY 1`,
        [req.params.id],
      ),
      pool.query(
        `SELECT count(*)::int AS entered, count(*) FILTER (WHERE status = 'running')::int AS running,
                count(*) FILTER (WHERE status = 'completed')::int AS completed, count(converted_at)::int AS converted
           FROM journey_runs WHERE journey_id = $1`,
        [req.params.id],
      ),
    ]);
    const nodes: Record<string, { entered: number; waiting: number; exits: Record<string, number> }> = {};
    const node = (id: string) => (nodes[id] ??= { entered: 0, waiting: 0, exits: {} });
    for (const r of counts.rows) {
      if (r.port === "") node(r.node_id).entered = r.count;
      else node(r.node_id).exits[r.port] = r.count;
    }
    for (const r of waiting.rows) node(r.current_node).waiting = r.n;
    return { versionId, nodes, variants: variants.rows, totals: totals.rows[0] };
  });
}
