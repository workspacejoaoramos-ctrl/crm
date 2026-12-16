import type { FastifyInstance } from "fastify";
import type { ClickHouseClient, Pool } from "@crm/db";
import { DATE_FIELDS, NUMBER_FIELDS, TEXT_FIELDS, parseDefinition, previewSegment, recomputeSegment } from "@crm/segments";
import { CORE_EVENT_TYPES } from "@crm/core";
import { z } from "zod";

const segmentBody = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).default(""),
  definition: z.unknown(),
});

export function segmentRoutes(app: FastifyInstance, deps: { pool: Pool; ch: ClickHouseClient }) {
  const { pool, ch } = deps;

  /** Field catalog with Spanish labels, used by the segment builder UI. */
  app.get("/segment-fields", async () => ({
    number: Object.entries(NUMBER_FIELDS).map(([id, label]) => ({ id, label })),
    date: Object.entries(DATE_FIELDS).map(([id, label]) => ({ id, label })),
    text: Object.entries(TEXT_FIELDS).map(([id, label]) => ({ id, label })),
    eventTypes: CORE_EVENT_TYPES,
  }));

  app.get<{ Params: { brand: string } }>("/brands/:brand/segments", async (req) => {
    const { rows } = await pool.query(
      `SELECT id, name, description, kind, member_count AS "memberCount", last_computed_at AS "lastComputedAt", updated_at AS "updatedAt"
         FROM segments WHERE brand_id = $1 AND archived_at IS NULL ORDER BY name`,
      [req.params.brand],
    );
    return rows;
  });

  app.get<{ Params: { brand: string; id: string } }>("/brands/:brand/segments/:id", async (req, reply) => {
    const { rows } = await pool.query(
      `SELECT id, name, description, kind, definition, member_count AS "memberCount", last_computed_at AS "lastComputedAt"
         FROM segments WHERE brand_id = $1 AND id = $2`,
      [req.params.brand, req.params.id],
    );
    return rows[0] ?? reply.code(404).send({ error: "not_found" });
  });

  app.post<{ Params: { brand: string } }>("/brands/:brand/segments", async (req, reply) => {
    const body = segmentBody.parse(req.body);
    const definition = parseDefinition(body.definition);
    const { rows } = await pool.query(
      `INSERT INTO segments (brand_id, name, description, definition) VALUES ($1, $2, $3, $4) RETURNING id`,
      [req.params.brand, body.name, body.description, JSON.stringify(definition)],
    );
    const result = await recomputeSegment(pool, ch, rows[0].id);
    return reply.code(201).send({ id: rows[0].id, memberCount: result.memberCount });
  });

  app.put<{ Params: { brand: string; id: string } }>("/brands/:brand/segments/:id", async (req, reply) => {
    const body = segmentBody.parse(req.body);
    const definition = parseDefinition(body.definition);
    const r = await pool.query(
      `UPDATE segments SET name = $3, description = $4, definition = $5, updated_at = now() WHERE brand_id = $1 AND id = $2`,
      [req.params.brand, req.params.id, body.name, body.description, JSON.stringify(definition)],
    );
    if (!r.rowCount) return reply.code(404).send({ error: "not_found" });
    const result = await recomputeSegment(pool, ch, Number(req.params.id));
    return { id: Number(req.params.id), memberCount: result.memberCount };
  });

  app.delete<{ Params: { brand: string; id: string } }>("/brands/:brand/segments/:id", async (req, reply) => {
    await pool.query(`UPDATE segments SET archived_at = now() WHERE brand_id = $1 AND id = $2`, [req.params.brand, req.params.id]);
    return reply.code(204).send();
  });

  /** Live audience size while the analyst edits conditions. */
  app.post<{ Params: { brand: string } }>("/brands/:brand/segments/preview", async (req) => {
    const { definition } = z.object({ definition: z.unknown() }).parse(req.body);
    return previewSegment(pool, ch, req.params.brand, definition);
  });

  app.post<{ Params: { brand: string; id: string } }>("/brands/:brand/segments/:id/recompute", async (req) => {
    const r = await recomputeSegment(pool, ch, Number(req.params.id));
    return { memberCount: r.memberCount, entered: r.entered.length, exited: r.exited.length };
  });
}
