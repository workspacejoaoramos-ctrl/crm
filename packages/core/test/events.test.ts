import { describe, expect, it } from "vitest";
import { canonicalEventSchema } from "../src/index.js";

const base = {
  transactionId: "tx-1",
  brand: "marca-mx",
  playerId: "p-1",
  type: "deposit",
  occurredAt: "2026-12-16T02:00:00.123Z",
  amount: { value: 500 },
};

describe("canonical event contract", () => {
  it("accepts a deposit and defaults currency to MXN", () => {
    const e = canonicalEventSchema.parse(base);
    expect(e.amount?.currency).toBe("MXN");
    expect(e.rollback).toBe(false);
    expect(e.properties).toEqual({});
  });

  it("requires amount on monetary events", () => {
    const r = canonicalEventSchema.safeParse({ ...base, amount: undefined });
    expect(r.success).toBe(false);
  });

  it("requires rollbackOf when rollback is true, and vice versa", () => {
    expect(canonicalEventSchema.safeParse({ ...base, transactionId: "tx-2", rollback: true }).success).toBe(false);
    expect(canonicalEventSchema.safeParse({ ...base, rollbackOf: "tx-1" }).success).toBe(false);
    expect(
      canonicalEventSchema.safeParse({ ...base, transactionId: "tx-2", rollback: true, rollbackOf: "tx-1", amount: undefined }).success,
    ).toBe(true);
  });

  it("rejects unknown types but accepts custom.* events", () => {
    expect(canonicalEventSchema.safeParse({ ...base, type: "jackpot" }).success).toBe(false);
    expect(canonicalEventSchema.safeParse({ ...base, type: "custom.vip_call", amount: undefined }).success).toBe(true);
  });

  it("validates consent and responsible gaming properties", () => {
    const consent = { ...base, type: "consent_changed", amount: undefined };
    expect(canonicalEventSchema.safeParse({ ...consent, properties: { channel: "sms", granted: false, source: "web" } }).success).toBe(true);
    expect(canonicalEventSchema.safeParse({ ...consent, properties: { channel: "fax", granted: false, source: "web" } }).success).toBe(false);
    const rg = { ...base, type: "responsible_gaming", amount: undefined };
    expect(canonicalEventSchema.safeParse({ ...rg, properties: { status: "self_exclusion" } }).success).toBe(true);
    expect(canonicalEventSchema.safeParse({ ...rg, properties: { status: "paused" } }).success).toBe(false);
  });

  it("validates player patch: E.164 phone and IANA time zone", () => {
    const ok = { ...base, type: "player_updated", amount: undefined, player: { phone: "+5215512345678", timezone: "America/Tijuana" } };
    expect(canonicalEventSchema.safeParse(ok).success).toBe(true);
    expect(canonicalEventSchema.safeParse({ ...ok, player: { phone: "5512345678" } }).success).toBe(false);
    expect(canonicalEventSchema.safeParse({ ...ok, player: { timezone: "Mars/Olympus" } }).success).toBe(false);
  });

  it("rejects timestamps without an offset and unknown top-level fields", () => {
    expect(canonicalEventSchema.safeParse({ ...base, occurredAt: "2026-12-16 02:00:00" }).success).toBe(false);
    expect(canonicalEventSchema.safeParse({ ...base, foo: 1 }).success).toBe(false);
  });
});
