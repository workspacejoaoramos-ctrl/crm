import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import type { Pool } from "@crm/db";
import { contactHash, type Gateway, type OutboundMessage, type SendRequest } from "@crm/messaging";
import { Dispatcher } from "../src/dispatcher.js";
import { freshDatabase } from "./db.js";

const redis = new Redis(process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15");
let pool: Pool;
let sent: OutboundMessage[];
let now: Date;
let failNext = false;

const capture = (channel: "email" | "sms"): Gateway => ({
  id: `test-${channel}`,
  channel,
  async send(m) {
    if (failNext) {
      failNext = false;
      throw new Error("provider down");
    }
    sent.push(m);
    return { providerMessageId: `prov-${m.messageId}` };
  },
});

let dispatcher: Dispatcher;

beforeEach(async () => {
  if (pool) await pool.end();
  pool = await freshDatabase();
  await redis.flushdb();
  sent = [];
  now = new Date("2026-12-16T16:00:00Z"); // Wednesday 10:00 in Mexico City
  dispatcher = new Dispatcher({
    pool,
    redis,
    gateways: { email: capture("email"), sms: capture("sms") },
    publicBaseUrl: "https://crm.example",
    unsubscribeSecret: "test-secret",
    now: () => now,
  });
  await pool.query(`
    INSERT INTO players (brand_id, external_id, timezone, locale, attributes) VALUES ('marca-mx', 'p-1', 'America/Mexico_City', 'es-MX', '{"firstName":"Ana"}');
    INSERT INTO player_contacts (player_id, email, email_status, phone) SELECT id, 'ana@example.mx', 'valid', '+525512345678' FROM players;
    INSERT INTO player_consents (player_id, channel, granted, source, changed_at)
      SELECT id, c, true, 'registro', now() FROM players, unnest(ARRAY['email','sms']) AS c;
  `);
});
afterAll(async () => {
  await pool?.end();
  redis.disconnect();
});

let n = 0;
const request = (over: Partial<SendRequest> = {}): SendRequest => ({
  idempotencyKey: `k-${++n}`,
  brand: "marca-mx",
  playerId: "p-1",
  channel: "email",
  category: "marketing",
  content: { subject: "Hola {{ player.firstName }}", html: "<p>Tu bono</p>", text: "Tu bono te espera" },
  data: {},
  source: { kind: "api" },
  ...over,
});
const status = async (key: string) =>
  (await pool.query("SELECT status, block_reasons FROM messages WHERE idempotency_key = $1", [key])).rows[0];

describe("dispatcher", () => {
  it("sends a compliant marketing email with legal footer and one-click unsubscribe", async () => {
    const r = request();
    expect(await dispatcher.submit(r)).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("Hola Ana");
    expect(sent[0]!.to).toBe("ana@example.mx");
    expect(sent[0]!.text).toContain("permiso SEGOB DGJS/TEST/2026");
    expect(sent[0]!.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(await dispatcher.submit(r)).toBe("duplicate");
    expect(sent).toHaveLength(1);
  });

  it("blocks self-excluded players and records the reason", async () => {
    await pool.query("UPDATE players SET rg_status = 'self_exclusion'");
    const r = request();
    expect(await dispatcher.submit(r)).toBe("blocked");
    expect(await status(r.idempotencyKey)).toEqual({ status: "blocked", block_reasons: ["responsible_gaming"] });
    expect(sent).toHaveLength(0);
  });

  it("blocks numbers on the REPEP", async () => {
    await pool.query("INSERT INTO suppressions (channel, value_hash, source) VALUES ('sms', $1, 'repep')", [contactHash("+525512345678")]);
    const r = request({ channel: "sms" });
    expect(await dispatcher.submit(r)).toBe("blocked");
    expect((await status(r.idempotencyKey)).block_reasons).toEqual(["suppressed"]);
  });

  it("defers outside the window and re-checks compliance when the window opens", async () => {
    now = new Date("2026-12-17T05:00:00Z"); // 23:00 local
    const a = request();
    const b = request();
    expect(await dispatcher.submit(a)).toBe("deferred");
    expect(await dispatcher.submit(b)).toBe("deferred");
    now = new Date("2026-12-17T14:00:00Z"); // 08:00 local
    await dispatcher.submit(request({ idempotencyKey: "noop", category: "operational" })); // unrelated
    await pool.query("UPDATE player_consents SET granted = false"); // player opted out overnight
    expect(await dispatcher.processDue()).toBe(2);
    expect((await status(a.idempotencyKey)).block_reasons).toEqual(["no_consent"]);
  });

  it("enforces frequency caps without spending quota on blocked messages", async () => {
    expect(await dispatcher.submit(request({ channel: "sms" }))).toBe("sent");
    const second = request({ channel: "sms" });
    expect(await dispatcher.submit(second)).toBe("blocked");
    expect((await status(second.idempotencyKey)).block_reasons).toEqual(["min_interval"]);
    now = new Date(now.getTime() + 3600_000); // past the 30 min interval, still inside the 1 SMS/24h cap
    const third = request({ channel: "sms" });
    expect(await dispatcher.submit(third)).toBe("blocked");
    expect((await status(third.idempotencyKey)).block_reasons).toEqual(["frequency_cap"]);
    expect(await dispatcher.submit(request({ channel: "email" }))).toBe("sent");
  });

  it("enforces the brand-wide daily cap (cost control)", async () => {
    await pool.query(`UPDATE brands SET send_limits = '{"global":[{"channel":"sms","windowSeconds":86400,"max":1}]}'`);
    await pool.query(`
      INSERT INTO players (brand_id, external_id, timezone) VALUES ('marca-mx', 'p-2', 'America/Monterrey');
      INSERT INTO player_contacts (player_id, phone) SELECT id, '5598765432' FROM players WHERE external_id = 'p-2';
      INSERT INTO player_consents (player_id, channel, granted, source, changed_at) SELECT id, 'sms', true, 'registro', now() FROM players WHERE external_id = 'p-2';`);
    expect(await dispatcher.submit(request({ channel: "sms" }))).toBe("sent");
    const other = request({ channel: "sms", playerId: "p-2" });
    expect(await dispatcher.submit(other)).toBe("blocked");
    expect((await status(other.idempotencyKey)).block_reasons).toEqual(["global_cap"]);
  });

  it("does not apply consent, window or caps to operational messages", async () => {
    await pool.query("UPDATE player_consents SET granted = false");
    now = new Date("2026-12-17T05:00:00Z");
    const r = request({ category: "operational", content: { subject: "Código", text: "Tu código es 1234" } });
    expect(await dispatcher.submit(r)).toBe("sent");
    expect(sent[0]!.text).toBe("Tu código es 1234");
  });

  it("marks provider errors and template errors as failed without sending", async () => {
    failNext = true;
    expect(await dispatcher.submit(request())).toBe("failed");
    const bad = request({ category: "operational", content: { subject: "x", text: "{{ player.firstName | nope }}" } });
    expect(await dispatcher.submit(bad)).toBe("failed");
    expect(sent).toHaveLength(0);
  });

  it("recovers crashed messages: retries before the provider call, never after", async () => {
    await pool.query(`
      INSERT INTO messages (brand_id, player_external_id, channel, category, idempotency_key, request, status, updated_at) VALUES
      ('marca-mx', 'p-1', 'email', 'marketing', 'crash-a', $1, 'processing', now() - interval '1 hour'),
      ('marca-mx', 'p-1', 'email', 'marketing', 'crash-b', $1, 'sending',    now() - interval '1 hour')`,
      [JSON.stringify(request({ idempotencyKey: "crash" }))],
    );
    await dispatcher.recoverStuck();
    expect((await status("crash-a")).status).toBe("sent");
    expect((await status("crash-b")).status).toBe("unknown");
    expect(sent).toHaveLength(1);
  });
});
