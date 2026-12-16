import { KafkaJS } from "@confluentinc/kafka-javascript";

export const TOPICS = {
  /** Canonical events, keyed by brand:playerId so each player's events stay in order. */
  events: "crm.events.v1",
  /** Messages the worker could not process, with the reason in a header. */
  eventsDlq: "crm.events.dlq.v1",
  /** Events after the ingest worker applied them (first time only). Journeys consume this. */
  eventsProcessed: "crm.events.processed.v1",
  /** Requests to send one message, keyed by brand:playerId. Only the dispatcher consumes them. */
  sendRequests: "crm.send.v1",
  sendRequestsDlq: "crm.send.dlq.v1",
} as const;

export type Kafka = KafkaJS.Kafka;
export type Producer = KafkaJS.Producer;
export type Consumer = KafkaJS.Consumer;
export type EachBatchPayload = KafkaJS.EachBatchPayload;

export function createKafka(brokers: string, clientId: string): KafkaJS.Kafka {
  return new KafkaJS.Kafka({
    kafkaJS: { brokers: brokers.split(",").map((b) => b.trim()), clientId, logLevel: KafkaJS.logLevel.WARN },
  });
}

/** Idempotent producer with acks=all: no duplicates or reordering caused by producer retries. */
export async function createProducer(kafka: KafkaJS.Kafka): Promise<KafkaJS.Producer> {
  const producer = kafka.producer({ kafkaJS: { idempotent: true, acks: -1 } });
  await producer.connect();
  return producer;
}

export async function ensureTopics(kafka: KafkaJS.Kafka, partitions: number, replicationFactor = 1): Promise<void> {
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    const missing = Object.values(TOPICS).filter((t) => !existing.has(t));
    if (missing.length) {
      await admin.createTopics({
        topics: missing.map((topic) => ({ topic, numPartitions: partitions, replicationFactor })),
      });
    }
  } finally {
    await admin.disconnect();
  }
}

export function eventKey(brand: string, playerId: string): string {
  return `${brand}:${playerId}`;
}
