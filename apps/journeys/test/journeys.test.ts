import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { createClickHouse, createPool, migratePostgres, type Pool } from "@crm/db";
import type { SendRequest } from "@crm/messaging";
import type { JourneyGraph } from "@crm/journeys";
import { createActivities } from "../src/activities.js";
import { TASK_QUEUE } from "../src/runs.js";
import { TriggerHandler } from "../src/triggers.js";

const PG = process.env.TEST_DATABASE_URL ?? "postgres://crm:crm@localhost:5432/crm_test";
let env: TestWorkflowEnvironment;
let worker: Worker;
let running: Promise<void>;
let pool: Pool;
let sent: SendRequest[] = [];
let triggers: TriggerHandler;
const ch = createClickHouse(process.env.TEST_CLICKHOUSE_URL ?? "http://crm:crm@localhost:8123/crm_test");

beforeAll(async () => {
  const path = process.env.TEMPORAL_TEST_SERVER_PATH;
  env = await TestWorkflowEnvironment.createTimeSkipping(path ? { server: { executable: { type: "existing-path", path } } } : undefined);
  pool = createPool(PG);
  worker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: TASK_QUEUE,
    workflowsPath: fileURLToPath(new URL("../src/workflows.ts", import.meta.url)),
    activities: createActivities({
      pool,
      ch,
      temporal: env.client,
      producer: { send: async (r: { messages: { value: string | null }[] }) => void sent.push(...r.messages.map((m) => JSON.parse(m.value!))) } as never,
      bonus: { grant: async (r) => ({ ok: true, externalId: `b-${r.reference}` }) },
    }),
  });
  running = worker.run();
  triggers = new TriggerHandler(pool, env.client, 0);
}, 120_000);

afterAll(async () => {
  worker?.shutdown();
  await running;
  await env?.teardown();
  await pool?.end();
  await ch.close();
});

beforeEach(async () => {
  sent = [];
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migratePostgres(pool);
  await pool.query(`
    INSERT INTO brands (id, name) VALUES ('marca-mx', 'Marca MX');
    INSERT INTO players (brand_id, external_id, timezone) VALUES ('marca-mx', 'p-1', 'America/Mexico_City'), ('marca-mx', 'p-2', 'America/Mexico_City');`);
});

let seq = 0;
async function publish(graph: JourneyGraph, settings: object = { reentry: "once" }): Promise<{ journeyId: number; versionId: number }> {
  const j = (await pool.query(`INSERT INTO journeys (brand_id, name, status, draft, settings) VALUES ('marca-mx', $1, 'active', $2, $3) RETURNING id`, [`J${++seq}`, graph, settings])).rows[0].id;
  const v = (await pool.query(`INSERT INTO journey_versions (journey_id, version, graph, settings) VALUES ($1, 1, $2, $3) RETURNING id`, [j, graph, settings])).rows[0].id;
  await pool.query(`UPDATE journeys SET active_version_id = $2 WHERE id = $1`, [j, v]);
  return { journeyId: j, versionId: v };
}

const event = (type: string, playerId = "p-1", extra: object = {}) => ({
  transactionId: `tx-${++seq}`,
  brand: "marca-mx",
  playerId,
  type,
  occurredAt: new Date().toISOString(),
  rollback: false,
  properties: {},
  ...extra,
});

const edge = (source: string, sourcePort: string, target: string) => ({ id: `${source}-${sourcePort}`, source, sourcePort, target });

async function waitFor<T>(fn: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error("timeout waiting for condition");
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function finished(runId?: string) {
  const id = runId ?? (await pool.query("SELECT id FROM journey_runs ORDER BY entered_at DESC LIMIT 1")).rows[0].id;
  await env.client.workflow.getHandle(`journey-run-${id}`).result();
  return (await pool.query("SELECT * FROM journey_runs WHERE id = $1", [id])).rows[0];
}

const stats = async (versionId: number) =>
  Object.fromEntries((await pool.query("SELECT node_id, port, count FROM journey_node_stats WHERE version_id = $1", [versionId])).rows.map((r) => [`${r.node_id}:${r.port}`, Number(r.count)]));

describe("journeys", () => {
  it("welcome flow: deposit -> email -> wait for a bet, or SMS after 24h", async () => {
    const { versionId } = await publish({
      nodes: [
        { id: "t", type: "trigger_event", config: { eventType: "deposit", filters: [{ key: "amount", op: "gte", value: 500 }] } },
        { id: "mail", type: "send_email", config: { subject: "¡Gracias!", text: "Hola {{ player.firstName }}", category: "marketing" } },
        { id: "wait", type: "wait_event", config: { eventType: "casino_bet", timeoutHours: 24 } },
        { id: "tag", type: "add_tag", config: { tag: "activo" } },
        { id: "sms", type: "send_sms", config: { text: "Tu bono te espera", category: "marketing" } },
      ],
      edges: [edge("t", "next", "mail"), edge("mail", "next", "wait"), edge("wait", "event", "tag"), edge("wait", "timeout", "sms")],
    });

    expect((await triggers.handle(event("deposit", "p-1", { amount: { value: 100, currency: "MXN" } }) as never)).started).toBe(0); // below filter
    expect((await triggers.handle(event("deposit", "p-1", { amount: { value: 800, currency: "MXN" } }) as never)).started).toBe(1);
    const run = await finished();

    expect(run.status).toBe("completed");
    expect(sent.map((s) => s.channel)).toEqual(["email", "sms"]);
    expect(sent[0]).toMatchObject({ playerId: "p-1", category: "marketing", content: { subject: "¡Gracias!" }, data: { event: { amount: 800 } } });
    expect(await stats(versionId)).toMatchObject({ "t:": 1, "mail:": 1, "wait:timeout": 1, "sms:": 1 });
    // Re-entry "once": a second deposit does not start the journey again.
    expect((await triggers.handle(event("deposit", "p-1", { amount: { value: 900, currency: "MXN" } }) as never)).started).toBe(0);
  }, 60_000);

  it("a waiting run continues on the event branch when the player bets", async () => {
    await publish({
      nodes: [
        { id: "t", type: "trigger_event", config: { eventType: "player_registered" } },
        { id: "wait", type: "wait_event", config: { eventType: "casino_bet", timeoutHours: 72 } },
        { id: "tag", type: "add_tag", config: { tag: "apostador" } },
      ],
      edges: [edge("t", "next", "wait"), edge("wait", "event", "tag")],
    });
    await triggers.handle(event("player_registered") as never);
    await waitFor(async () => (await pool.query("SELECT 1 FROM journey_waits")).rowCount);
    expect((await triggers.handle(event("casino_bet", "p-1", { amount: { value: 10, currency: "MXN" } }) as never)).signalled).toBe(1);
    await finished();
    expect((await pool.query("SELECT tags FROM players WHERE external_id = 'p-1'")).rows[0].tags).toEqual(["apostador"]);
    expect((await pool.query("SELECT count(*)::int AS n FROM journey_waits")).rows[0].n).toBe(0);
  }, 60_000);

  it("delays, splits traffic deterministically and records the variant", async () => {
    await publish({
      nodes: [
        { id: "t", type: "trigger_event", config: { eventType: "login" } },
        { id: "d", type: "delay", config: { amount: 3, unit: "days" } },
        { id: "ab", type: "split", config: { branches: [{ id: "a", label: "A", percent: 50 }, { id: "control", label: "Control", percent: 50, control: true }] } },
        { id: "push", type: "send_push", config: { title: "¡Te extrañamos!", text: "Vuelve hoy" } },
      ],
      edges: [edge("t", "next", "d"), edge("d", "next", "ab"), edge("ab", "a", "push")],
    }, { reentry: "always" });
    await triggers.handle(event("login", "p-1") as never);
    await triggers.handle(event("login", "p-2") as never);
    const runs = (await pool.query("SELECT id FROM journey_runs")).rows;
    const results = await Promise.all(runs.map((r) => finished(r.id)));
    for (const r of results) expect(["a", "control"]).toContain(r.variant);
    expect(sent.length).toBe(results.filter((r) => r.variant === "a").length);
  }, 60_000);

  it("grants bonuses within the daily budget and never to self-excluded players", async () => {
    await pool.query("INSERT INTO players (brand_id, external_id, rg_status) VALUES ('marca-mx', 'p-3', 'self_exclusion')");
    await publish({
      nodes: [
        { id: "t", type: "trigger_event", config: { eventType: "deposit" } },
        { id: "bono", type: "grant_bonus", config: { bonusTemplateId: "giros-50", cost: 60, dailyBudget: 100 } },
        { id: "ok", type: "add_tag", config: { tag: "bono_ok" } },
        { id: "no", type: "add_tag", config: { tag: "bono_no" } },
      ],
      edges: [edge("t", "next", "bono"), edge("bono", "granted", "ok"), edge("bono", "rejected", "no")],
    });
    for (const p of ["p-1", "p-2", "p-3"]) {
      await triggers.handle(event("deposit", p, { amount: { value: 100, currency: "MXN" } }) as never);
      await finished();
    }
    const grants = (await pool.query("SELECT p.external_id, g.status, g.reason FROM bonus_grants g JOIN players p ON p.id = g.player_id ORDER BY g.id")).rows;
    expect(grants).toEqual([
      { external_id: "p-1", status: "granted", reason: null },
      { external_id: "p-2", status: "rejected", reason: "daily_budget" },
      { external_id: "p-3", status: "rejected", reason: "responsible_gaming" },
    ]);
  }, 60_000);

  it("records conversions for the journey goal", async () => {
    await publish(
      { nodes: [{ id: "t", type: "trigger_event", config: { eventType: "player_registered" } }, { id: "s", type: "stop", config: {} }], edges: [edge("t", "next", "s")] },
      { reentry: "once", goal: { eventType: "deposit", windowDays: 7 } },
    );
    await triggers.handle(event("player_registered") as never);
    await finished();
    expect((await triggers.handle(event("deposit", "p-1", { amount: { value: 50, currency: "MXN" } }) as never)).converted).toBe(1);
  }, 60_000);

  it("ignores events older than 240 hours", async () => {
    await publish({ nodes: [{ id: "t", type: "trigger_event", config: { eventType: "login" } }, { id: "s", type: "stop", config: {} }], edges: [edge("t", "next", "s")] });
    const old = event("login", "p-1", { occurredAt: new Date(Date.now() - 11 * 86_400_000).toISOString() });
    expect((await triggers.handle(old as never)).started).toBe(0);
  });
});
