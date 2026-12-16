import { createClient, type ClickHouseClient } from "@clickhouse/client";

export type { ClickHouseClient };

export function createClickHouse(url: string): ClickHouseClient {
  return createClient({ url, clickhouse_settings: { date_time_input_format: "best_effort" } });
}

export interface EventRow {
  brand: string;
  player_id: string;
  type: string;
  transaction_id: string;
  occurred_at: string;
  received_at: string;
  is_rollback: 0 | 1;
  rollback_of: string;
  amount: string | null;
  currency: string;
  properties: string;
}

export async function insertEvents(ch: ClickHouseClient, rows: EventRow[]): Promise<void> {
  if (rows.length === 0) return;
  await ch.insert({ table: "events", values: rows, format: "JSONEachRow" });
}
