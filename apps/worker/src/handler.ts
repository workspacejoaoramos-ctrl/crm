import { canonicalEventSchema, type CanonicalEvent } from "@crm/core";
import { withTransaction, type EventRow, type Pool } from "@crm/db";
import { applyEvent, UnknownBrandError, type ApplyResult } from "./process.js";

export interface RawMessage {
  key: string | null;
  value: string | null;
}

export interface DeadLetter {
  message: RawMessage;
  reason: string;
}

export interface BatchOutcome {
  rows: EventRow[];
  deadLetters: DeadLetter[];
  results: ApplyResult[];
}

/**
 * Processes a batch of bus messages. Invalid messages and events for unknown brands go to the
 * dead-letter list; infrastructure errors throw so the batch is retried (at-least-once).
 * Every valid event yields a ClickHouse row, duplicates included: the ReplacingMergeTree
 * collapses them, and this guarantees no row is lost if a previous attempt failed after
 * the Postgres commit.
 */
export async function handleBatch(pool: Pool, messages: RawMessage[], now = new Date()): Promise<BatchOutcome> {
  const out: BatchOutcome = { rows: [], deadLetters: [], results: [] };
  for (const message of messages) {
    let event: CanonicalEvent;
    try {
      event = canonicalEventSchema.parse(JSON.parse(message.value ?? ""));
    } catch (err) {
      out.deadLetters.push({ message, reason: `invalid_event: ${(err as Error).message.slice(0, 500)}` });
      continue;
    }
    try {
      out.results.push(await withTransaction(pool, (db) => applyEvent(db, event)));
    } catch (err) {
      if (err instanceof UnknownBrandError) {
        out.deadLetters.push({ message, reason: "unknown_brand" });
        continue;
      }
      throw err;
    }
    out.rows.push(toRow(event, now));
  }
  return out;
}

export function toRow(e: CanonicalEvent, receivedAt: Date): EventRow {
  return {
    brand: e.brand,
    player_id: e.playerId,
    type: e.type,
    transaction_id: e.transactionId,
    occurred_at: new Date(e.occurredAt).toISOString(),
    received_at: receivedAt.toISOString(),
    is_rollback: e.rollback ? 1 : 0,
    rollback_of: e.rollbackOf ?? "",
    amount: e.amount ? e.amount.value.toFixed(2) : null,
    currency: e.amount?.currency ?? "",
    properties: JSON.stringify(e.properties),
  };
}
