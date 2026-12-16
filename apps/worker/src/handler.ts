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
  /** Events applied for the first time, to publish downstream (journeys). Duplicates excluded. */
  applied: CanonicalEvent[];
}

/**
 * Processes a batch of bus messages. Invalid messages and events for unknown brands go to the
 * dead-letter list; infrastructure errors throw so the batch is retried (at-least-once).
 * Every valid event yields a ClickHouse row, duplicates included: the ReplacingMergeTree
 * collapses them, and this guarantees no row is lost if a previous attempt failed after
 * the Postgres commit.
 */
export async function handleBatch(pool: Pool, messages: RawMessage[], now = new Date()): Promise<BatchOutcome> {
  const out: BatchOutcome = { rows: [], deadLetters: [], results: [], applied: [] };
  for (const message of messages) {
    let event: CanonicalEvent;
    try {
      event = canonicalEventSchema.parse(JSON.parse(message.value ?? ""));
    } catch (err) {
      out.deadLetters.push({ message, reason: `invalid_event: ${(err as Error).message.slice(0, 500)}` });
      continue;
    }
    try {
      const result = await withTransaction(pool, (db) => applyEvent(db, event));
      out.results.push(result);
      if (result === "applied") out.applied.push(event);
    } catch (err) {
      if (err instanceof UnknownBrandError) {
        out.deadLetters.push({ message, reason: "unknown_brand" });
        continue;
      }
      // Errors caused by the data or the query itself will fail the same way on every retry and
      // would block the partition forever. Dead-letter them; retry only infrastructure errors.
      if (isDeterministicDbError(err)) {
        out.deadLetters.push({ message, reason: `db_error: ${(err as Error).message.slice(0, 300)}` });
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

/** SQLSTATE classes 22 (data exception), 23 (constraint violation) and 42 (syntax or access rule). */
export function isDeterministicDbError(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  return typeof code === "string" && /^(22|23|42)/.test(code);
}
