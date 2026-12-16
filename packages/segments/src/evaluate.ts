import type { ClickHouseClient, PoolClient } from "@crm/db";
import { compareNumbers, compileWhere, type ActivityBinding } from "./compile.js";
import { activityConditions, type Condition, type Group } from "./definition.js";

type Activity = Extract<Condition, { kind: "activity" }>;

export interface EvaluateOptions {
  brand: string;
  now?: Date;
  /** Restrict to one player (real-time checks inside journeys). */
  playerId?: number;
}

/**
 * Resolves activity conditions in ClickHouse, then runs the whole definition as one Postgres query.
 * Must run inside a transaction: activity results live in temp tables dropped at commit.
 * Returns the SQL to select matching player ids, ready to be wrapped (count, insert, sample).
 */
export async function prepareSegmentQuery(
  db: PoolClient,
  ch: ClickHouseClient,
  def: Group,
  opts: EvaluateOptions,
): Promise<{ sql: string; params: unknown[] }> {
  const now = opts.now ?? new Date();
  const bindings = new Map<Condition, ActivityBinding>();
  let externalId: string | undefined;
  if (opts.playerId !== undefined) {
    const r = await db.query<{ external_id: string }>("SELECT external_id FROM players WHERE id = $1", [opts.playerId]);
    externalId = r.rows[0]?.external_id;
  }

  for (const [i, cond] of activityConditions(def).entries()) {
    const table = `seg_activity_${i}`;
    // A condition satisfied by zero activity ("bet less than 3 times") must include players
    // with no events at all, which ClickHouse cannot list. Query the complement instead.
    const complement = compareNumbers(cond.op, 0, cond.value);
    const ids = await activityPlayers(ch, cond, opts.brand, now, complement, externalId);
    await db.query(`CREATE TEMP TABLE ${table} (external_id text PRIMARY KEY) ON COMMIT DROP`);
    for (let j = 0; j < ids.length; j += 10_000) {
      await db.query(`INSERT INTO ${table} SELECT unnest($1::text[]) ON CONFLICT DO NOTHING`, [ids.slice(j, j + 10_000)]);
    }
    bindings.set(cond, { table, complement });
  }

  const { where, params } = compileWhere(def, bindings, now);
  params.push(opts.brand);
  let sql = `SELECT p.id FROM players p WHERE p.brand_id = $${params.length} AND ${where}`;
  if (opts.playerId !== undefined) {
    params.push(opts.playerId);
    sql += ` AND p.id = $${params.length}`;
  }
  return { sql, params };
}

const CH_OPS: Record<string, string> = { eq: "=", neq: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=" };

async function activityPlayers(
  ch: ClickHouseClient,
  c: Activity,
  brand: string,
  now: Date,
  complement: boolean,
  externalId?: string,
): Promise<string[]> {
  const agg = c.metric === "count" ? "count()" : "sum(toFloat64(ifNull(amount, 0)))";
  const having = `${agg} ${CH_OPS[c.op]} {value:Float64}`;
  const result = await ch.query({
    query: `
      SELECT player_id FROM events FINAL
      WHERE brand = {brand:String} AND type = {type:String} AND is_rollback = 0
        AND occurred_at >= {since:DateTime64(3)}
        ${externalId ? "AND player_id = {player:String}" : ""}
        AND (player_id, transaction_id) NOT IN (
          SELECT player_id, rollback_of FROM events FINAL
          WHERE brand = {brand:String} AND type = {type:String} AND is_rollback = 1
        )
      GROUP BY player_id
      HAVING ${complement ? `NOT (${having})` : having}`,
    query_params: {
      brand,
      type: c.eventType,
      since: new Date(now.getTime() - c.windowDays * 86_400_000).toISOString().replace("T", " ").replace("Z", ""),
      value: c.value,
      player: externalId ?? "",
    },
    format: "JSONEachRow",
  });
  return (await result.json<{ player_id: string }>()).map((r) => r.player_id);
}
