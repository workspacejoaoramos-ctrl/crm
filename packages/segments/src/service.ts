import { withTransaction, type ClickHouseClient, type Pool } from "@crm/db";
import { parseDefinition, type Group } from "./definition.js";
import { prepareSegmentQuery } from "./evaluate.js";

export interface SegmentPreview {
  count: number;
  sample: { id: number; externalId: string }[];
}

/** Audience size and a sample, without saving anything (the builder calls this on every change). */
export async function previewSegment(pool: Pool, ch: ClickHouseClient, brand: string, definition: unknown, now?: Date): Promise<SegmentPreview> {
  const def = parseDefinition(definition);
  return withTransaction(pool, async (db) => {
    const { sql, params } = await prepareSegmentQuery(db, ch, def, { brand, now });
    const count = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) s`, params);
    const sample = await db.query<{ id: number; external_id: string }>(
      `SELECT p.id, p.external_id FROM players p WHERE p.id IN (${sql}) ORDER BY p.id LIMIT 20`,
      params,
    );
    return { count: count.rows[0]!.n, sample: sample.rows.map((r) => ({ id: r.id, externalId: r.external_id })) };
  });
}

/** Real-time check for one player (journey "check profile" nodes). */
export async function playerMatches(pool: Pool, ch: ClickHouseClient, brand: string, playerId: number, definition: Group | unknown, now?: Date): Promise<boolean> {
  const def = parseDefinition(definition);
  return withTransaction(pool, async (db) => {
    const { sql, params } = await prepareSegmentQuery(db, ch, def, { brand, playerId, now });
    return ((await db.query(sql, params)).rowCount ?? 0) > 0;
  });
}

export interface RecomputeResult {
  segmentId: number;
  memberCount: number;
  entered: number[];
  exited: number[];
}

/**
 * Recomputes a dynamic segment and returns who entered and who left, so journeys can react
 * to "entered segment". Serialized per segment with an advisory lock.
 */
export async function recomputeSegment(pool: Pool, ch: ClickHouseClient, segmentId: number, now?: Date): Promise<RecomputeResult> {
  return withTransaction(pool, async (db) => {
    const seg = (await db.query(`SELECT id, brand_id, kind, definition FROM segments WHERE id = $1 FOR UPDATE`, [segmentId])).rows[0];
    if (!seg) throw new Error(`Segment ${segmentId} not found`);
    if (seg.kind !== "dynamic") {
      const n = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM segment_members WHERE segment_id = $1`, [segmentId])).rows[0]!.n;
      return { segmentId, memberCount: n, entered: [], exited: [] };
    }
    const def = parseDefinition(seg.definition);
    const { sql, params } = await prepareSegmentQuery(db, ch, def, { brand: seg.brand_id, now });
    await db.query(`CREATE TEMP TABLE seg_new (id bigint PRIMARY KEY) ON COMMIT DROP`);
    await db.query(`INSERT INTO seg_new ${sql}`, params);
    const entered = await db.query<{ player_id: number }>(
      `INSERT INTO segment_members (segment_id, player_id)
       SELECT $1, id FROM seg_new ON CONFLICT DO NOTHING RETURNING player_id`,
      [segmentId],
    );
    const exited = await db.query<{ player_id: number }>(
      `DELETE FROM segment_members m WHERE m.segment_id = $1 AND NOT EXISTS (SELECT 1 FROM seg_new n WHERE n.id = m.player_id)
       RETURNING player_id`,
      [segmentId],
    );
    const count = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM seg_new`)).rows[0]!.n;
    await db.query(`UPDATE segments SET member_count = $2, last_computed_at = now(), updated_at = now() WHERE id = $1`, [segmentId, count]);
    return {
      segmentId,
      memberCount: count,
      entered: entered.rows.map((r) => r.player_id),
      exited: exited.rows.map((r) => r.player_id),
    };
  });
}
