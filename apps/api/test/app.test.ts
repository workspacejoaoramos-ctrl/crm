import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClickHouse, createPool, migratePostgres, type Pool } from "@crm/db";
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
    ch: createClickHouse(process.env.TEST_CLICKHOUSE_URL ?? "http://crm:crm@localhost:8123/crm_test"),
    adminToken: "admin-token",
    temporal: null,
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

describe("back office API", () => {
  const auth = { authorization: "Bearer admin-token" };

  it("requires the admin token", async () => {
    expect((await app.inject({ method: "GET", url: "/admin/v1/brands" })).statusCode).toBe(401);
    const wrong = await app.inject({ method: "GET", url: "/admin/v1/brands", headers: { authorization: "Bearer nope-nope-n" } });
    expect(wrong.statusCode).toBe(401);
  });

  it("updates brand settings and validates them", async () => {
    const ok = await app.inject({
      method: "PATCH",
      url: "/admin/v1/brands/marca-mx",
      headers: auth,
      payload: { segobPermit: "DGJS/1", pausedChannels: ["sms"] },
    });
    expect(ok.json()).toMatchObject({ segobPermit: "DGJS/1", pausedChannels: ["sms"], consentMode: "opt_in" });
    const bad = await app.inject({ method: "PATCH", url: "/admin/v1/brands/marca-mx", headers: auth, payload: { consentMode: "maybe" } });
    expect(bad.statusCode).toBe(400);
  });

  it("creates a segment, computes it and rejects invalid definitions", async () => {
    await pool.query("INSERT INTO players (brand_id, external_id, deposit_count) VALUES ('marca-mx', 'seg-1', 3), ('marca-mx', 'seg-2', 0)");
    const definition = { kind: "group", combinator: "and", conditions: [{ kind: "number", field: "deposit_count", op: "gt", value: 0 }] };
    const base = "/admin/v1/brands/marca-mx/segments";
    const preview = await app.inject({ method: "POST", url: `${base}/preview`, headers: auth, payload: { definition } });
    expect(preview.json().count).toBe(1);
    const created = await app.inject({ method: "POST", url: base, headers: auth, payload: { name: "Depositantes", definition } });
    expect(created.statusCode).toBe(201);
    expect(created.json().memberCount).toBe(1);
    const dup = await app.inject({ method: "POST", url: base, headers: auth, payload: { name: "Depositantes", definition } });
    expect(dup.statusCode).toBe(409);
    const bad = await app.inject({
      method: "POST",
      url: `${base}/preview`,
      headers: auth,
      payload: { definition: { kind: "group", combinator: "xor", conditions: [] } },
    });
    expect(bad.statusCode).toBe(400);
  });

  it("shows a player with masked contact data", async () => {
    await pool.query(
      `INSERT INTO player_contacts (player_id, email, phone) SELECT id, 'secreto@example.mx', '+525512345678' FROM players WHERE external_id = 'seg-1'`,
    );
    const res = await app.inject({ method: "GET", url: "/admin/v1/brands/marca-mx/players/seg-1", headers: auth });
    expect(res.json().contacts).toMatchObject({ email: "se***@example.mx", phone: "+525******78" });
    expect(res.json().segments.map((s: { name: string }) => s.name)).toEqual(["Depositantes"]);
  });
});

describe("journeys API", () => {
  const auth = { authorization: "Bearer admin-token" };
  const base = "/admin/v1/brands/marca-mx/journeys";
  const graph = {
    nodes: [
      { id: "t", type: "trigger_event", position: { x: 0, y: 0 }, config: { eventType: "player_registered" } },
      { id: "m", type: "send_email", position: { x: 0, y: 120 }, config: { subject: "Bienvenido", text: "Hola" } },
    ],
    edges: [{ id: "e1", source: "t", sourcePort: "next", target: "m" }],
  };

  it("saves drafts, refuses to publish invalid ones and publishes versions", async () => {
    const created = await app.inject({ method: "POST", url: base, headers: auth, payload: { name: "Bienvenida", graph: { nodes: [], edges: [] } } });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    const invalid = await app.inject({ method: "POST", url: `${base}/${id}/publish`, headers: auth });
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().issues[0]).toMatchObject({ code: "trigger_missing", message: "La jornada necesita un disparador" });

    await app.inject({ method: "PUT", url: `${base}/${id}`, headers: auth, payload: { name: "Bienvenida", graph } });
    const v1 = await app.inject({ method: "POST", url: `${base}/${id}/publish`, headers: auth });
    expect(v1.json().version).toBe(1);
    const v2 = await app.inject({ method: "POST", url: `${base}/${id}/publish`, headers: auth });
    expect(v2.json().version).toBe(2);

    const list = await app.inject({ method: "GET", url: base, headers: auth });
    expect(list.json()[0]).toMatchObject({ name: "Bienvenida", status: "active", activeVersion: 2, triggerType: "trigger_event", entered: 0 });

    const paused = await app.inject({ method: "POST", url: `${base}/${id}/status`, headers: auth, payload: { status: "paused" } });
    expect(paused.json()).toEqual({ status: "paused" });
    const stats = await app.inject({ method: "GET", url: `${base}/${id}/stats`, headers: auth });
    expect(stats.json().totals).toEqual({ entered: 0, running: 0, completed: 0, converted: 0 });
  });

  it("serves the node catalog in Spanish", async () => {
    const res = await app.inject({ method: "GET", url: "/admin/v1/journey-nodes", headers: auth });
    expect(res.json().wait_event).toMatchObject({ label: "Esperar evento", ports: { event: "Ocurrió", timeout: "Venció el plazo" } });
  });
});
