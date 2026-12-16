import { TOPICS, createKafka, createProducer, ensureTopics, eventKey } from "@crm/bus";
import { createClickHouse, createPool, insertEvents, migrateClickHouse, migratePostgres } from "@crm/db";
import { handleBatch } from "./handler.js";

const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is required`);
  return v;
};

const pool = createPool(env("DATABASE_URL"));
const ch = createClickHouse(env("CLICKHOUSE_URL", "http://localhost:8123"));
if (env("RUN_MIGRATIONS", "true") === "true") {
  await migratePostgres(pool);
  await migrateClickHouse(ch);
}

const kafka = createKafka(env("KAFKA_BROKERS", "localhost:9092"), "crm-ingest-worker");
await ensureTopics(kafka, Number(env("KAFKA_PARTITIONS", "12")));
const producer = await createProducer(kafka);
const dlq = producer;
const consumer = kafka.consumer({ kafkaJS: { groupId: "crm-ingest", fromBeginning: true } });
await consumer.connect();
await consumer.subscribe({ topics: [TOPICS.events] });

await consumer.run({
  partitionsConsumedConcurrently: Number(env("WORKER_CONCURRENCY", "4")),
  eachBatch: async ({ batch }) => {
    const messages = batch.messages.map((m) => ({ key: m.key?.toString() ?? null, value: m.value?.toString() ?? null }));
    const { rows, deadLetters, applied } = await handleBatch(pool, messages);
    if (deadLetters.length) {
      await dlq.send({
        topic: TOPICS.eventsDlq,
        messages: deadLetters.map((d) => ({
          key: d.message.key,
          value: d.message.value,
          headers: { reason: d.reason, source_topic: batch.topic },
        })),
      });
      console.warn(JSON.stringify({ msg: "dead_letters", count: deadLetters.length, reasons: deadLetters.map((d) => d.reason) }));
    }
    await insertEvents(ch, rows);
    // Downstream consumers (journeys) read events only after the profile reflects them,
    // so consent, segments and responsible-gaming state are current when a journey reacts.
    if (applied.length) {
      await producer.send({
        topic: TOPICS.eventsProcessed,
        messages: applied.map((e) => ({ key: eventKey(e.brand, e.playerId), value: JSON.stringify(e) })),
      });
    }
  },
});

const shutdown = async () => {
  await consumer.disconnect();
  await dlq.disconnect();
  await ch.close();
  await pool.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
console.log("ingest worker running");
