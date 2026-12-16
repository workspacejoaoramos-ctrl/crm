import { TOPICS, createKafka, createProducer, ensureTopics } from "@crm/bus";
import { createPool } from "@crm/db";
import { sendRequestSchema } from "@crm/messaging";
import { Redis } from "ioredis";
import { Dispatcher } from "./dispatcher.js";
import { gatewaysFromEnv } from "./gateways.js";

const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is required`);
  return v;
};

const pool = createPool(env("DATABASE_URL"));
const redis = new Redis(env("REDIS_URL", "redis://localhost:6379"));
const dispatcher = new Dispatcher({
  pool,
  redis,
  gateways: gatewaysFromEnv(process.env),
  publicBaseUrl: env("PUBLIC_BASE_URL", "http://localhost:3000"),
  unsubscribeSecret: env("UNSUBSCRIBE_SECRET"),
});

const kafka = createKafka(env("KAFKA_BROKERS", "localhost:9092"), "crm-dispatcher");
await ensureTopics(kafka, Number(env("KAFKA_PARTITIONS", "12")));
const dlq = await createProducer(kafka);
const consumer = kafka.consumer({ kafkaJS: { groupId: "crm-dispatcher", fromBeginning: true } });
await consumer.connect();
await consumer.subscribe({ topics: [TOPICS.sendRequests] });

await consumer.run({
  partitionsConsumedConcurrently: Number(env("DISPATCHER_CONCURRENCY", "4")),
  eachMessage: async ({ message }) => {
    const raw = message.value?.toString() ?? "";
    let parsed;
    try {
      parsed = sendRequestSchema.parse(JSON.parse(raw));
    } catch (err) {
      await dlq.send({
        topic: TOPICS.sendRequestsDlq,
        messages: [{ key: message.key, value: message.value, headers: { reason: `invalid_request: ${(err as Error).message.slice(0, 500)}` } }],
      });
      return;
    }
    await dispatcher.submit(parsed);
  },
});

// Deferred messages (outside the send window) and crash recovery.
let ticking = false;
const timer = setInterval(async () => {
  if (ticking) return;
  ticking = true;
  try {
    await dispatcher.recoverStuck();
    while ((await dispatcher.processDue()) > 0);
  } catch (err) {
    console.error("scheduler tick failed", err);
  } finally {
    ticking = false;
  }
}, Number(env("SCHEDULER_INTERVAL_MS", "30000")));

const shutdown = async () => {
  clearInterval(timer);
  await consumer.disconnect();
  await dlq.disconnect();
  redis.disconnect();
  await pool.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
console.log("dispatcher running");
