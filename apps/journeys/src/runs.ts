import type { Client } from "@temporalio/client";
import { WorkflowExecutionAlreadyStartedError } from "@temporalio/client";
import type { Pool } from "@crm/db";
import { journeySettingsSchema } from "@crm/journeys";
import type { JourneyRunInput } from "./workflows.js";

import { TASK_QUEUE } from "@crm/journeys/schedules";

export { TASK_QUEUE };

export interface ActiveJourney {
  journeyId: number;
  versionId: number;
  brand: string;
  settings: ReturnType<typeof journeySettingsSchema.parse>;
}

export type StartOutcome = "started" | "skipped_reentry" | "skipped_running";

/**
 * Enters a player into a journey, honouring the re-entry policy. Callers must not call this
 * concurrently for the same player (the event consumer is ordered per player; broadcasts
 * process each player once).
 */
export async function startRun(
  pool: Pool,
  temporal: Client,
  journey: ActiveJourney,
  player: { id: number; externalId: string },
  event?: Record<string, unknown>,
): Promise<StartOutcome> {
  const last = (
    await pool.query<{ status: string; entered_at: Date }>(
      `SELECT status, entered_at FROM journey_runs WHERE journey_id = $1 AND player_id = $2 ORDER BY entered_at DESC LIMIT 1`,
      [journey.journeyId, player.id],
    )
  ).rows[0];
  if (last) {
    if (last.status === "running") return "skipped_running";
    const { reentry, cooldownDays } = journey.settings;
    if (reentry === "once") return "skipped_reentry";
    if (reentry === "cooldown" && Date.now() - last.entered_at.getTime() < (cooldownDays ?? 1) * 86_400_000) return "skipped_reentry";
  }

  const runId = (
    await pool.query<{ id: string }>(
      `INSERT INTO journey_runs (journey_id, version_id, brand_id, player_id, player_external_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [journey.journeyId, journey.versionId, journey.brand, player.id, player.externalId],
    )
  ).rows[0]!.id;

  const input: JourneyRunInput = {
    runId,
    journeyId: journey.journeyId,
    versionId: journey.versionId,
    brand: journey.brand,
    playerId: player.id,
    playerExternalId: player.externalId,
    event,
  };
  try {
    await temporal.workflow.start("journeyRun", { taskQueue: TASK_QUEUE, workflowId: `journey-run-${runId}`, args: [input] });
  } catch (err) {
    if (!(err instanceof WorkflowExecutionAlreadyStartedError)) {
      await pool.query(`UPDATE journey_runs SET status = 'failed', ended_at = now() WHERE id = $1`, [runId]);
      throw err;
    }
  }
  return "started";
}

export async function loadActiveJourney(pool: Pool, journeyId: number): Promise<ActiveJourney | null> {
  const r = (
    await pool.query(
      `SELECT j.id, j.brand_id, v.id AS version_id, v.settings FROM journeys j JOIN journey_versions v ON v.id = j.active_version_id
        WHERE j.id = $1 AND j.status = 'active'`,
      [journeyId],
    )
  ).rows[0];
  return r ? { journeyId: r.id, versionId: r.version_id, brand: r.brand_id, settings: journeySettingsSchema.parse(r.settings) } : null;
}
