import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migratePostgres, type Pool } from "@crm/db";
import type { CanonicalEvent } from "@crm/core";
import { buildApp } from "../src/app.js";
import { hashKey } from "../src/auth.js";
import { signUnsubscribe, type SendRequest } from "@crm/messaging";

const url = process.env.TEST_DATABASE_URL ?? "postgres://crm:crm@localhost:5432/crm_test";
let pool: Pool;
const published: CanonicalEvent[] = [];
const sends: SendRequest[] = [];
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  pool = createPool(url);
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migratePostgres(pool);
  await pool.query("INSERT INTO brands (id, name) VALUES ('marca-mx', 'Marca MX')");
  await pool.query("INSERT INTO api_keys (brand_id, key_hash, label) VALUES ('marca-mx', $1, 'test')", [hashKey("secret")]);
  app = buildApp({
    pool,
    logLevel: "silent",
    unsubscribeSecret: "s",
    publish: async (events) => void published.push(...events),
    publishSend: async (r) => void sends.push(...r),
  });
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

const deposit = (tx: string, brand = "marca-mx") => ({
  transactionId: tx,
  brand,
  playerId: "p-1",
  type: "deposit",
  occurredAt: "2026-12-16T02:00:00.000Z",
  amount: { value: 100 },
});

describe("ingestion API", () => {
  it("rejects requests without a valid key", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/events", payload: deposit("a") });
    expect(res.statusCode).toBe(401);
  });

  it("accepts valid events and reports invalid ones per item", async () => {
    published.length = 0;
    const res = await app.inject({
      method: "POST",
      url: "/v1/events",
      headers: { "x-api-key": "secret" },
      payload: [deposit("b"), { ...deposit("c"), amount: undefined }, deposit("d", "otra-marca")],
    });
    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(body.accepted).toBe(1);
    expect(body.rejected.map((r: { index: number }) => r.index)).toEqual([1, 2]);
    expect(published.map((e) => e.transactionId)).toEqual(["b"]);
  });

  it("returns 400 when nothing is valid and 413 for oversized batches", async () => {
    const bad = await app.inject({ method: "POST", url: "/v1/events", headers: { "x-api-key": "secret" }, payload: { foo: 1 } });
    expect(bad.statusCode).toBe(400);
    const big = await app.inject({
      method: "POST",
      url: "/v1/events",
      headers: { "x-api-key": "secret" },
      payload: Array.from({ length: 501 }, (_, i) => deposit(`x${i}`)),
    });
    expect(big.statusCode).toBe(413);
  });

  it("routes native payloads through adapters", async () => {
    const ok = await app.inject({ method: "POST", url: "/v1/ingest/generic", headers: { "x-api-key": "secret" }, payload: deposit("e") });
    expect(ok.statusCode).toBe(202);
    const missing = await app.inject({ method: "POST", url: "/v1/ingest/acme", headers: { "x-api-key": "secret" }, payload: {} });
    expect(missing.statusCode).toBe(404);
  });
});

describe("messages and unsubscribe", () => {
  it("queues valid send requests for the dispatcher", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/messages",
      headers: { "x-api-key": "secret" },
      payload: [
        { idempotencyKey: "m1", brand: "marca-mx", playerId: "p-1", channel: "sms", category: "marketing", content: { text: "Hola" } },
        { idempotencyKey: "m2", brand: "marca-mx", playerId: "p-1", channel: "email", category: "marketing", content: { text: "sin asunto" } },
      ],
    });
    expect(res.json()).toMatchObject({ accepted: 1, rejected: [{ index: 1 }] });
    expect(sends.map((s) => s.idempotencyKey)).toEqual(["m1"]);
  });

  it("shows a confirmation on GET and records the opt-out only on POST", async () => {
    published.length = 0;
    const token = signUnsubscribe({ brand: "marca-mx", playerId: "p-1", channel: "email" }, "s");
    const get = await app.inject({ method: "GET", url: `/u/${token}` });
    expect(get.statusCode).toBe(200);
    expect(get.body).toContain("correo electrónico");
    expect(published).toHaveLength(0);
    const post = await app.inject({ method: "POST", url: `/u/${token}` });
    expect(post.statusCode).toBe(200);
    expect(published[0]).toMatchObject({ type: "consent_changed", playerId: "p-1", properties: { channel: "email", granted: false } });
    expect((await app.inject({ method: "POST", url: "/u/forged.token" })).statusCode).toBe(404);
  });
});
