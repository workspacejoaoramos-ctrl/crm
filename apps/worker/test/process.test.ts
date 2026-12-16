import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Pool } from "@crm/db";
import { handleBatch } from "../src/handler.js";
import { freshDatabase } from "./db.js";

let pool: Pool;

beforeEach(async () => {
  if (pool) await pool.end();
  pool = await freshDatabase();
});
afterAll(async () => pool?.end());

let seq = 0;
function ev(over: Record<string, unknown>) {
  return {
    transactionId: `tx-${++seq}`,
    brand: "marca-mx",
    playerId: "p-1",
    occurredAt: "2026-12-16T02:00:00.000Z",
    ...over,
  };
}
const msg = (e: unknown) => ({ key: "marca-mx:p-1", value: JSON.stringify(e) });
const run = (...events: unknown[]) => handleBatch(pool, events.map(msg));
const player = async () => (await pool.query("SELECT * FROM players WHERE external_id = 'p-1'")).rows[0];

describe("ingest worker", () => {
  it("creates the player with brand defaults and aggregates deposits", async () => {
    await run(
      ev({ type: "deposit", amount: { value: 100 }, occurredAt: "2026-12-10T10:00:00Z" }),
      ev({ type: "deposit", amount: { value: 250.5 }, occurredAt: "2026-12-12T10:00:00Z" }),
    );
    const p = await player();
    expect(p.timezone).toBe("America/Mexico_City");
    expect(p.locale).toBe("es-MX");
    expect(p.deposit_count).toBe(2);
    expect(p.deposit_total).toBe("350.50");
    expect(p.first_deposit_at.toISOString()).toBe("2026-12-10T10:00:00.000Z");
    expect(p.last_deposit_at.toISOString()).toBe("2026-12-12T10:00:00.000Z");
  });

  it("aggregates bets, wins, settlements and withdrawals", async () => {
    await run(
      ev({ type: "casino_bet", amount: { value: 100 } }),
      ev({ type: "sports_bet", amount: { value: 50 } }),
      ev({ type: "casino_win", amount: { value: 180 } }),
      ev({ type: "sports_settlement", amount: { value: 120 } }),
      ev({ type: "withdrawal", amount: { value: 200 } }),
    );
    const p = await player();
    expect([p.bet_count, p.bet_total, p.win_total, p.withdrawal_count, p.withdrawal_total]).toEqual([2, "150.00", "300.00", 1, "200.00"]);
  });

  it("is idempotent: a replayed event changes nothing but still yields a ClickHouse row", async () => {
    const deposit = ev({ type: "deposit", amount: { value: 100 } });
    expect((await run(deposit)).applied).toHaveLength(1);
    const second = await run(deposit);
    expect(second.results).toEqual(["duplicate"]);
    expect(second.applied).toHaveLength(0); // journeys never see a replayed event
    expect(second.rows).toHaveLength(1);
    expect((await player()).deposit_count).toBe(1);
  });

  it("reverses aggregates on rollback, once", async () => {
    await run(ev({ type: "deposit", amount: { value: 100 }, transactionId: "dep-1" }));
    const rb = ev({ type: "deposit", rollback: true, rollbackOf: "dep-1", transactionId: "dep-1-rb" });
    await run(rb, rb);
    const p = await player();
    expect(p.deposit_count).toBe(0);
    expect(p.deposit_total).toBe("0.00");
  });

  it("honours a rollback that arrives before its original", async () => {
    await run(ev({ type: "casino_bet", rollback: true, rollbackOf: "bet-1", transactionId: "bet-1-rb" }));
    const r = await run(ev({ type: "casino_bet", amount: { value: 40 }, transactionId: "bet-1" }));
    expect(r.results).toEqual(["rolled_back_before_arrival"]);
    const p = await player();
    expect(p.bet_count).toBe(0);
    expect(p.bet_total).toBe("0.00");
  });

  it("ignores profile updates older than the last one applied", async () => {
    await run(
      ev({ type: "player_updated", occurredAt: "2026-12-16T10:00:00Z", player: { timezone: "America/Tijuana", email: "new@example.mx" } }),
      ev({ type: "player_updated", occurredAt: "2026-12-15T10:00:00Z", player: { timezone: "America/Cancun", email: "old@example.mx" } }),
    );
    const p = await player();
    expect(p.timezone).toBe("America/Tijuana");
    const c = (await pool.query("SELECT * FROM player_contacts WHERE player_id = $1", [p.id])).rows[0];
    expect(c.email).toBe("new@example.mx");
  });

  it("resets email status when the address changes", async () => {
    await run(ev({ type: "player_updated", occurredAt: "2026-12-15T10:00:00Z", player: { email: "a@example.mx" } }));
    await pool.query("UPDATE player_contacts SET email_status = 'bounced'");
    await run(ev({ type: "player_updated", occurredAt: "2026-12-16T10:00:00Z", player: { email: "b@example.mx" } }));
    const c = (await pool.query("SELECT email, email_status FROM player_contacts")).rows[0];
    expect(c).toEqual({ email: "b@example.mx", email_status: "unknown" });
  });

  it("keeps consent history and the newest consent per channel", async () => {
    await run(
      ev({ type: "consent_changed", occurredAt: "2026-12-16T10:00:00Z", properties: { channel: "sms", granted: false, source: "app" } }),
      ev({ type: "consent_changed", occurredAt: "2026-12-01T10:00:00Z", properties: { channel: "sms", granted: true, source: "registro" } }),
    );
    const current = (await pool.query("SELECT granted, source FROM player_consents WHERE channel = 'sms'")).rows[0];
    expect(current).toEqual({ granted: false, source: "app" });
    expect((await pool.query("SELECT count(*)::int AS n FROM player_consent_history")).rows[0].n).toBe(2);
  });

  it("applies and lifts responsible gaming blocks", async () => {
    await run(ev({ type: "responsible_gaming", occurredAt: "2026-12-10T10:00:00Z", properties: { status: "self_exclusion" } }));
    expect((await player()).rg_status).toBe("self_exclusion");
    await run(ev({ type: "responsible_gaming", occurredAt: "2026-12-12T10:00:00Z", properties: { status: "lifted" } }));
    expect((await player()).rg_status).toBe("none");
  });

  it("sends invalid messages and unknown brands to the dead-letter list", async () => {
    const out = await handleBatch(pool, [
      { key: null, value: "not json" },
      msg(ev({ type: "deposit" })),
      msg(ev({ type: "login", brand: "otra-marca" })),
    ]);
    expect(out.deadLetters.map((d) => d.reason.split(":")[0])).toEqual(["invalid_event", "invalid_event", "unknown_brand"]);
    expect(out.rows).toHaveLength(0);
  });
});

describe("poison messages", () => {
  it("classifies data and query errors as deterministic, connection errors as retryable", async () => {
    const { isDeterministicDbError } = await import("../src/handler.js");
    expect(isDeterministicDbError({ code: "42P18" })).toBe(true);
    expect(isDeterministicDbError({ code: "23505" })).toBe(true);
    expect(isDeterministicDbError({ code: "08006" })).toBe(false);
    expect(isDeterministicDbError(new Error("ECONNREFUSED"))).toBe(false);
  });
});
