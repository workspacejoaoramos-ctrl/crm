import { fileURLToPath } from "node:url";
import { Client, Connection } from "@temporalio/client";
import { NativeConnection, Worker } from "@temporalio/worker";
import { TOPICS, createKafka, createProducer, ensureTopics } from "@crm/bus";
import { canonicalEventSchema } from "@crm/core";
import { createClickHouse, createPool } from "@crm/db";
import { createActivities } from "./activities.js";
import { simulatedBonusProvider } from "./bonus.js";
import { TASK_QUEUE } from "./runs.js";
import { ensureSegmentRefreshSchedule } from "@crm/journeys/schedules";
import { TriggerHandler } from "./triggers.js";

const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is required`);
  return v;
};

const temporalAddress = env("TEMPORAL_ADDRESS", "localhost:7233");
const namespace = env("TEMPORAL_NAMESPACE", "default");
const pool = createPool(env("DATABASE_URL"));
const ch = createClickHouse(env("CLICKHOUSE_URL", "http://localhost:8123"));
const temporal = new Client({ connection: await Connection.connect({ address: temporalAddress }), namespace });
const kafka = createKafka(env("KAFKA_BROKERS", "localhost:9092"), "crm-journeys");
await ensureTopics(kafka, Number(env("KAFKA_PARTITIONS", "12")));
const producer = await createProducer(kafka);

const worker = await Worker.create({
  connection: await NativeConnection.connect({ address: temporalAddress }),
  namespace,
  taskQueue: TASK_QUEUE,
  workflowsPath: fileURLToPath(new URL("./workflows.js", import.meta.url)),
  activities: createActivities({ pool, ch, producer, temporal, bonus: simulatedBonusProvider }),
});
await ensureSegmentRefreshSchedule(temporal, Number(env("SEGMENT_REFRESH_MINUTES", "15")));

// Event triggers, waits and conversions, from events the ingest worker has already applied.
const triggers = new TriggerHandler(pool, temporal);
const consumer = kafka.consumer({ kafkaJS: { groupId: "crm-journeys", fromBeginning: false } });
await consumer.connect();
await consumer.subscribe({ topics: [TOPICS.eventsProcessed] });
await consumer.run({
  partitionsConsumedConcurrently: Number(env("TRIGGER_CONCURRENCY", "4")),
  eachMessage: async ({ message }) => {
    const parsed = canonicalEventSchema.safeParse(JSON.parse(message.value?.toString() ?? "null"));
    if (!parsed.success) return;
    await triggers.handle(parsed.data);
  },
});

const shutdown = async () => {
  worker.shutdown();
  await consumer.disconnect();
  await producer.disconnect();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
console.log("journeys worker running");
await worker.run();
await ch.close();
await pool.end();
process.exit(0);
