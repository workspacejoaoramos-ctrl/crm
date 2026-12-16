import { TOPICS, createKafka, createProducer, ensureTopics, eventKey } from "@crm/bus";
import { createClickHouse, createPool } from "@crm/db";
import { Client as TemporalClient, Connection } from "@temporalio/client";
import { buildApp } from "./app.js";

const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is required`);
  return v;
};

const pool = createPool(env("DATABASE_URL"));
const kafka = createKafka(env("KAFKA_BROKERS", "localhost:9092"), "crm-api");
await ensureTopics(kafka, Number(env("KAFKA_PARTITIONS", "12")));
const producer = await createProducer(kafka);

const ch = createClickHouse(env("CLICKHOUSE_URL", "http://localhost:8123"));
let temporal: TemporalClient | null = null;
try {
  const connection = await Connection.connect({ address: env("TEMPORAL_ADDRESS", "localhost:7233"), connectTimeout: "5s" });
  temporal = new TemporalClient({ connection, namespace: env("TEMPORAL_NAMESPACE", "default") });
} catch (err) {
  console.warn(`Temporal unavailable, scheduled campaigns cannot be published: ${(err as Error).message}`);
}
const app = buildApp({
  temporal,
  ch,
  adminToken: env("ADMIN_TOKEN"),
  pool,
  logLevel: env("LOG_LEVEL", "info"),
  unsubscribeSecret: env("UNSUBSCRIBE_SECRET"),
  publishSend: async (requests) => {
    await producer.send({
      topic: TOPICS.sendRequests,
      messages: requests.map((r) => ({ key: eventKey(r.brand, r.playerId), value: JSON.stringify(r) })),
    });
  },
  publish: async (events) => {
    await producer.send({
      topic: TOPICS.events,
      messages: events.map((e) => ({ key: eventKey(e.brand, e.playerId), value: JSON.stringify(e) })),
    });
  },
});

const shutdown = async () => {
  await app.close();
  await producer.disconnect();
  await pool.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: Number(env("PORT", "3000")) });
