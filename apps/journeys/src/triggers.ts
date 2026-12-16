import type { Client } from "@temporalio/client";
import type { CanonicalEvent } from "@crm/core";
import type { Pool } from "@crm/db";
import { journeySettingsSchema, type JourneyGraph } from "@crm/journeys";
import { startRun, type ActiveJourney } from "./runs.js";

/** Like the market leaders: old events (replays, backfills) never start journeys. */
export const MAX_EVENT_AGE_MS = 240 * 3_600_000;

interface EventJourney extends ActiveJourney {
  eventType: string;
  filters: { key: string; op: string; value: string | number | boolean }[];
  segmentId?: number;
}

export interface TriggerOutcome {
  started: number;
  signalled: number;
  converted: number;
}

/**
 * Reacts to one ingested event: wakes runs waiting for it, records conversions and starts
 * journeys triggered by it. Events reach this consumer ordered per player.
 */
export class TriggerHandler {
  private cache: { at: number; journeys: EventJourney[] } | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly temporal: Client,
    private readonly cacheMs = 15_000,
    private readonly now: () => number = Date.now,
  ) {}

  async handle(e: CanonicalEvent): Promise<TriggerOutcome> {
    const out: TriggerOutcome = { started: 0, signalled: 0, converted: 0 };
    if (e.rollback) return out;

    // 1. Runs waiting for this event ("esperar evento").
    const waits = await this.pool.query<{ workflow_id: string }>(
      `SELECT workflow_id FROM journey_waits WHERE brand_id = $1 AND player_external_id = $2 AND event_type = $3 AND expires_at > now()`,
      [e.brand, e.playerId, e.type],
    );
    for (const w of waits.rows) {
      try {
        await this.temporal.workflow.getHandle(w.workflow_id).signal("event", { type: e.type, properties: e.properties });
        out.signalled++;
      } catch {
        // The run ended in the meantime; its wait row is stale.
        await this.pool.query(`DELETE FROM journey_waits WHERE workflow_id = $1`, [w.workflow_id]);
      }
    }

    // 2. Journey-level conversion goals.
    const conv = await this.pool.query(
      `UPDATE journey_runs r SET converted_at = $3
         FROM journey_versions v
        WHERE v.id = r.version_id AND r.brand_id = $1 AND r.player_external_id = $2 AND r.converted_at IS NULL
          AND v.settings->'goal'->>'eventType' = $4
          AND r.entered_at <= $3 AND r.entered_at > $3::timestamptz - make_interval(days => (v.settings->'goal'->>'windowDays')::int)`,
      [e.brand, e.playerId, e.occurredAt, e.type],
    );
    out.converted = conv.rowCount ?? 0;

    // 3. Journeys triggered by this event type.
    if (this.now() - new Date(e.occurredAt).getTime() > MAX_EVENT_AGE_MS) return out;
    const candidates = (await this.activeEventJourneys()).filter((j) => j.brand === e.brand && j.eventType === e.type && matchesFilters(j.filters, { ...e.properties, amount: e.amount?.value }));
    if (!candidates.length) return out;
    const player = (
      await this.pool.query<{ id: number }>(`SELECT id FROM players WHERE brand_id = $1 AND external_id = $2`, [e.brand, e.playerId])
    ).rows[0];
    if (!player) return out; // Cannot happen: processed events come after the ingest worker created the player.

    for (const j of candidates) {
      if (j.segmentId) {
        const member = await this.pool.query(`SELECT 1 FROM segment_members WHERE segment_id = $1 AND player_id = $2`, [j.segmentId, player.id]);
        if (!member.rowCount) continue;
      }
      const r = await startRun(this.pool, this.temporal, j, { id: player.id, externalId: e.playerId }, { type: e.type, amount: e.amount?.value, ...e.properties });
      if (r === "started") out.started++;
    }
    return out;
  }

  private async activeEventJourneys(): Promise<EventJourney[]> {
    if (this.cache && this.now() - this.cache.at < this.cacheMs) return this.cache.journeys;
    const { rows } = await this.pool.query<{ id: number; brand_id: string; version_id: number; graph: JourneyGraph; settings: unknown }>(
      `SELECT j.id, j.brand_id, v.id AS version_id, v.graph, v.settings
         FROM journeys j JOIN journey_versions v ON v.id = j.active_version_id WHERE j.status = 'active'`,
    );
    const journeys = rows.flatMap((r) => {
      const t = r.graph.nodes.find((n) => n.type === "trigger_event");
      if (!t) return [];
      const c = t.config as { eventType: string; filters?: EventJourney["filters"]; segmentId?: number };
      return [{ journeyId: r.id, versionId: r.version_id, brand: r.brand_id, settings: journeySettingsSchema.parse(r.settings), eventType: c.eventType, filters: c.filters ?? [], segmentId: c.segmentId }];
    });
    this.cache = { at: this.now(), journeys };
    return journeys;
  }
}

export function matchesFilters(filters: EventJourney["filters"], props: Record<string, unknown>): boolean {
  return filters.every((f) => {
    const v = props[f.key];
    if (v === undefined) return false;
    switch (f.op) {
      case "eq": return v === f.value;
      case "neq": return v !== f.value;
      case "gt": return Number(v) > Number(f.value);
      case "gte": return Number(v) >= Number(f.value);
      case "lt": return Number(v) < Number(f.value);
      case "lte": return Number(v) <= Number(f.value);
      default: return false;
    }
  });
}
