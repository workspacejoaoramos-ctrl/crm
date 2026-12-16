import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createClickHouse, createPool, insertEvents, migrateClickHouse, migratePostgres, type EventRow, type Pool } from "@crm/db";
import { playerMatches, previewSegment, recomputeSegment, type Group } from "../src/index.js";

const PG = process.env.TEST_DATABASE_URL ?? "postgres://crm:crm@localhost:5432/crm_test";
const CH = process.env.TEST_CLICKHOUSE_URL ?? "http://crm:crm@localhost:8123";
const now = new Date("2026-12-16T12:00:00Z");
let pool: Pool;
const admin = createClickHouse(CH);
const ch = createClickHouse(`${CH}/crm_test`);

const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const ev = (player: string, type: string, tx: string, d: number, amount: number | null, rollbackOf = ""): EventRow => ({
  brand: "marca-mx",
  player_id: player,
  type,
  transaction_id: tx,
  occurred_at: daysAgo(d),
  received_at: now.toISOString(),
  is_rollback: rollbackOf ? 1 : 0,
  rollback_of: rollbackOf,
  amount: amount === null ? null : amount.toFixed(2),
  currency: "MXN",
  properties: "{}",
});

beforeAll(async () => {
  await admin.command({ query: "DROP DATABASE IF EXISTS crm_test" });
  await admin.command({ query: "CREATE DATABASE crm_test" });
  await migrateClickHouse(ch);
  await insertEvents(ch, [
    ev("ana", "casino_bet", "b1", 2, 100),
    ev("ana", "casino_bet", "b2", 3, 400),
    ev("ana", "casino_bet", "b3", 40, 9000), // outside 30 days
    ev("beto", "casino_bet", "b4", 1, 50),
    ev("beto", "casino_bet", "b5", 1, 5000),
    ev("beto", "casino_bet", "b5-rb", 1, null, "b5"), // rolled back
  ]);
});

beforeEach(async () => {
  if (pool) await pool.end();
  pool = createPool(PG);
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migratePostgres(pool);
  await pool.query(`
    INSERT INTO brands (id, name) VALUES ('marca-mx', 'Marca MX');
    INSERT INTO players (brand_id, external_id, country, deposit_count, deposit_total, last_login_at, tags, attributes) VALUES
      ('marca-mx', 'ana',  'MX', 5, 2000, '2026-12-15T00:00:00Z', '{vip}', '{"favoriteGame":"ruleta","level":3}'),
      ('marca-mx', 'beto', 'MX', 1, 100,  '2026-10-01T00:00:00Z', '{}',    '{"level":1}'),
      ('marca-mx', 'caro', 'CO', 0, 0,    NULL,                   '{}',    '{}');
    INSERT INTO player_consents (player_id, channel, granted, source, changed_at)
      SELECT id, 'email', true, 'registro', now() FROM players WHERE external_id IN ('ana', 'caro');
  `);
});
afterAll(async () => {
  await pool?.end();
  await ch.close();
  await admin.close();
});

const names = async (def: Group) => {
  const r = await previewSegment(pool, ch, "marca-mx", def, now);
  const ids = r.sample.map((s) => s.externalId).sort();
  expect(ids).toHaveLength(r.count);
  return ids;
};
const and = (...conditions: Group["conditions"]): Group => ({ kind: "group", combinator: "and", conditions });

describe("segments", () => {
  it("filters on profile numbers, dates, text, tags, attributes and consent", async () => {
    expect(await names(and({ kind: "number", field: "deposit_count", op: "gte", value: 1 }))).toEqual(["ana", "beto"]);
    expect(await names(and({ kind: "date", field: "last_login_at", op: "within_last_days", value: 7 }))).toEqual(["ana"]);
    expect(await names(and({ kind: "date", field: "last_login_at", op: "not_within_last_days", value: 7 }))).toEqual(["beto", "caro"]);
    expect(await names(and({ kind: "text", field: "country", op: "neq", value: "MX" }))).toEqual(["caro"]);
    expect(await names(and({ kind: "tag", op: "has", value: "vip" }))).toEqual(["ana"]);
    expect(await names(and({ kind: "attribute", key: "level", op: "gte", value: 2 }))).toEqual(["ana"]);
    expect(await names(and({ kind: "attribute", key: "favoriteGame", op: "neq", value: "ruleta" }))).toEqual(["beto", "caro"]);
    expect(await names(and({ kind: "consent", channel: "email", granted: false }))).toEqual(["beto"]);
  });

  it("aggregates activity in ClickHouse over a time window, ignoring rolled-back events", async () => {
    // Ana: 500 in 30 days (9000 is older). Beto: 50 (5000 was rolled back).
    const sum = (op: "gte" | "lt", value: number) =>
      and({ kind: "activity", eventType: "casino_bet", metric: "sum", windowDays: 30, op, value });
    expect(await names(sum("gte", 500))).toEqual(["ana"]);
    expect(await names(sum("gte", 1000))).toEqual([]);
  });

  it("includes players with no activity when the condition is satisfied by zero", async () => {
    const lt = and({ kind: "activity", eventType: "casino_bet", metric: "count", windowDays: 30, op: "lt", value: 2 });
    expect(await names(lt)).toEqual(["beto", "caro"]);
  });

  it("combines OR groups, negation and nesting", async () => {
    const def: Group = {
      kind: "group",
      combinator: "or",
      conditions: [
        { kind: "tag", op: "has", value: "vip" },
        { kind: "group", combinator: "and", negate: true, conditions: [{ kind: "text", field: "country", op: "eq", value: "MX" }] },
      ],
    };
    expect(await names(def)).toEqual(["ana", "caro"]);
  });

  it("recomputes membership and reports who entered and who left", async () => {
    const def = and({ kind: "number", field: "deposit_count", op: "gte", value: 1 });
    const id = (await pool.query("INSERT INTO segments (brand_id, name, definition) VALUES ('marca-mx', 'Depositantes', $1) RETURNING id", [def])).rows[0].id;
    const first = await recomputeSegment(pool, ch, id, now);
    expect(first.memberCount).toBe(2);
    expect(first.entered).toHaveLength(2);
    await pool.query("UPDATE players SET deposit_count = 0 WHERE external_id = 'beto'; UPDATE players SET deposit_count = 1 WHERE external_id = 'caro'");
    const second = await recomputeSegment(pool, ch, id, now);
    const ext = async (ids: number[]) => (await pool.query("SELECT external_id FROM players WHERE id = ANY($1)", [ids])).rows.map((r) => r.external_id);
    expect(await ext(second.entered)).toEqual(["caro"]);
    expect(await ext(second.exited)).toEqual(["beto"]);
    // Segment conditions on other segments use the stored membership.
    expect(await names(and({ kind: "segment", op: "in", segmentId: id }))).toEqual(["ana", "caro"]);
  });

  it("checks a single player in real time", async () => {
    const ana = (await pool.query("SELECT id FROM players WHERE external_id = 'ana'")).rows[0].id;
    const def = and({ kind: "activity", eventType: "casino_bet", metric: "count", windowDays: 30, op: "gte", value: 2 });
    expect(await playerMatches(pool, ch, "marca-mx", ana, def, now)).toBe(true);
    const beto = (await pool.query("SELECT id FROM players WHERE external_id = 'beto'")).rows[0].id;
    expect(await playerMatches(pool, ch, "marca-mx", beto, def, now)).toBe(false);
  });

  it("rejects unknown fields and excessive nesting", async () => {
    await expect(previewSegment(pool, ch, "marca-mx", and({ kind: "number", field: "password", op: "eq", value: 1 } as never), now)).rejects.toThrow();
    let deep: Group = and();
    for (let i = 0; i < 11; i++) deep = and(deep);
    await expect(previewSegment(pool, ch, "marca-mx", deep, now)).rejects.toThrow(/deeper/);
  });
});
