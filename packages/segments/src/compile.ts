import type { Condition, Group } from "./definition.js";

const NUMBER_SQL: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };

export function compareNumbers(op: string, a: number, b: number): boolean {
  switch (op) {
    case "eq": return a === b;
    case "neq": return a !== b;
    case "gt": return a > b;
    case "gte": return a >= b;
    case "lt": return a < b;
    case "lte": return a <= b;
    default: throw new Error(`Unknown operator ${op}`);
  }
}

/** Where an activity condition's matching players are, after the ClickHouse step. */
export interface ActivityBinding {
  /** Temp table holding external ids. */
  table: string;
  /** true: the table holds players that do NOT satisfy the condition (conditions satisfied by zero activity). */
  complement: boolean;
}

export interface CompiledSql {
  where: string;
  params: unknown[];
}

/**
 * Compiles a definition to a WHERE clause over `players p`. Activity conditions must already be
 * resolved into temp tables (see evaluate.ts); `bindings` maps each one (by object identity).
 */
export function compileWhere(def: Group, bindings: Map<Condition, ActivityBinding>, now: Date): CompiledSql {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  const condition = (c: Condition): string => {
    switch (c.kind) {
      case "number":
        return `p.${c.field} ${NUMBER_SQL[c.op]} ${p(c.value)}`;
      case "date": {
        const col = `p.${c.field}`;
        switch (c.op) {
          case "is_empty": return `${col} IS NULL`;
          case "is_not_empty": return `${col} IS NOT NULL`;
          case "within_last_days":
            return `${col} >= ${p(new Date(now.getTime() - Number(c.value) * 86_400_000))}::timestamptz`;
          case "not_within_last_days":
            return `(${col} IS NULL OR ${col} < ${p(new Date(now.getTime() - Number(c.value) * 86_400_000))}::timestamptz)`;
          case "before": return `${col} < ${p(c.value)}::timestamptz`;
          case "after": return `${col} > ${p(c.value)}::timestamptz`;
        }
        throw new Error("unreachable");
      }
      case "text": {
        const col = `p.${c.field}`;
        const list = Array.isArray(c.value) ? c.value : [c.value];
        if (c.op === "eq" || c.op === "in") return `${col} = ANY(${p(list)}::text[])`;
        return `(${col} IS NULL OR NOT (${col} = ANY(${p(list)}::text[])))`;
      }
      case "tag":
        return c.op === "has" ? `${p(c.value)} = ANY(p.tags)` : `NOT (${p(c.value)} = ANY(p.tags))`;
      case "attribute": {
        const key = p(c.key);
        if (c.op === "exists") return `p.attributes ? ${key}`;
        if (c.op === "not_exists") return `NOT (p.attributes ? ${key})`;
        if (typeof c.value === "number") {
          return `(CASE WHEN jsonb_typeof(p.attributes->${key}) = 'number' THEN (p.attributes->>${key})::numeric END) ${NUMBER_SQL[c.op]} ${p(c.value)}`;
        }
        if (c.op !== "eq" && c.op !== "neq") throw new Error(`Operator ${c.op} needs a numeric value`);
        const eq = `p.attributes->>${key} = ${p(String(c.value))}`;
        return c.op === "eq" ? eq : `NOT COALESCE(${eq}, false)`;
      }
      case "consent": {
        const q = `EXISTS (SELECT 1 FROM player_consents pc WHERE pc.player_id = p.id AND pc.channel = ${p(c.channel)} AND pc.granted)`;
        return c.granted ? q : `NOT ${q}`;
      }
      case "activity": {
        const b = bindings.get(c);
        if (!b) throw new Error("Activity condition was not resolved");
        const inTable = `p.external_id IN (SELECT external_id FROM ${b.table})`;
        return b.complement ? `NOT (${inTable})` : inTable;
      }
      case "segment": {
        const q = `p.id IN (SELECT player_id FROM segment_members WHERE segment_id = ${p(c.segmentId)})`;
        return c.op === "in" ? q : `NOT (${q})`;
      }
    }
  };

  const group = (g: Group): string => {
    if (g.conditions.length === 0) return g.negate ? "FALSE" : "TRUE";
    const parts = g.conditions.map((c) => (c.kind === "group" ? group(c) : condition(c)));
    const joined = `(${parts.join(g.combinator === "and" ? " AND " : " OR ")})`;
    return g.negate ? `NOT ${joined}` : joined;
  };

  return { where: group(def), params };
}
