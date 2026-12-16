import { ScheduleNotFoundError, type Client } from "@temporalio/client";
/** Temporal task queue served by the journeys worker. */
export const TASK_QUEUE = "crm-journeys";

export const SEGMENT_REFRESH_SCHEDULE = "crm-segment-entry-refresh";

/** Creates the periodic "entered segment" refresh if it does not exist yet. */
export async function ensureSegmentRefreshSchedule(temporal: Client, everyMinutes: number): Promise<void> {
  try {
    await temporal.schedule.getHandle(SEGMENT_REFRESH_SCHEDULE).describe();
  } catch (err) {
    if (!(err instanceof ScheduleNotFoundError)) throw err;
    await temporal.schedule.create({
      scheduleId: SEGMENT_REFRESH_SCHEDULE,
      spec: { intervals: [{ every: `${everyMinutes}m` }] },
      action: { type: "startWorkflow", workflowType: "segmentEntryRefresh", taskQueue: TASK_QUEUE, args: [] },
      policies: { overlap: "SKIP" },
    });
  }
}

export const journeyScheduleId = (journeyId: number) => `crm-journey-${journeyId}`;

/** Scheduled campaigns: one Temporal schedule per journey, in the brand's time zone. */
export async function upsertJourneySchedule(temporal: Client, journeyId: number, cron: string, timezone: string): Promise<void> {
  const scheduleId = journeyScheduleId(journeyId);
  const spec = { cronExpressions: [cron], timezone };
  const action = { type: "startWorkflow" as const, workflowType: "journeyBroadcast", taskQueue: TASK_QUEUE, args: [{ journeyId }] };
  try {
    await temporal.schedule.getHandle(scheduleId).update((prev) => ({ ...prev, spec, action, state: { ...prev.state, paused: false } }));
  } catch (err) {
    if (!(err instanceof ScheduleNotFoundError)) throw err;
    await temporal.schedule.create({ scheduleId, spec, action, policies: { overlap: "SKIP" } });
  }
}

export async function pauseJourneySchedule(temporal: Client, journeyId: number, paused: boolean): Promise<void> {
  try {
    const h = temporal.schedule.getHandle(journeyScheduleId(journeyId));
    await (paused ? h.pause("Jornada pausada") : h.unpause("Jornada reactivada"));
  } catch (err) {
    if (!(err instanceof ScheduleNotFoundError)) throw err;
  }
}
