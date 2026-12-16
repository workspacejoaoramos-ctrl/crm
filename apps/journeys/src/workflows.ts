/**
 * Temporal workflows. This file runs in Temporal's deterministic sandbox: no I/O, no Date.now,
 * no Math.random. Everything with side effects or current time goes through activities.
 */
import { condition, defineSignal, proxyActivities, setHandler, sleep, workflowInfo } from "@temporalio/workflow";
import { durationMs, isTrigger, nextNode, pickBranch, type JourneyGraph, type JourneyNode } from "@crm/journeys/graph";
import type { Activities } from "./activities.js";

const act = proxyActivities<Activities>({
  startToCloseTimeout: "1 minute",
  retry: { initialInterval: "2s", maximumInterval: "5m", maximumAttempts: 20 },
});
// Calls to systems we do not control: few retries, the journey goes on either way.
const external = proxyActivities<Activities>({ startToCloseTimeout: "30 seconds", retry: { maximumAttempts: 3 } });
const broadcast = proxyActivities<Activities>({ startToCloseTimeout: "2 hours", heartbeatTimeout: "2 minutes", retry: { maximumAttempts: 3 } });

export interface JourneyRunInput {
  runId: string;
  journeyId: number;
  versionId: number;
  brand: string;
  playerId: number;
  playerExternalId: string;
  /** Properties of the triggering event, available to templates as event.* */
  event?: Record<string, unknown>;
}

export interface IncomingEvent {
  type: string;
  properties: Record<string, unknown>;
}

export const eventSignal = defineSignal<[IncomingEvent]>("event");

/** Safety net against a malformed graph: no real journey has this many steps. */
const MAX_STEPS = 500;

/** One player going through one published journey version. */
export async function journeyRun(input: JourneyRunInput): Promise<void> {
  const graph: JourneyGraph = await act.loadGraph(input.versionId);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const ctx = { runId: input.runId, versionId: input.versionId, journeyId: input.journeyId, brand: input.brand, playerId: input.playerId, playerExternalId: input.playerExternalId };

  let waitingFor: string | undefined;
  let received: IncomingEvent | undefined;
  setHandler(eventSignal, (e) => {
    if (waitingFor && e.type === waitingFor) received = e;
  });

  const trigger = graph.nodes.find((n) => isTrigger(n.type))!;
  let current = nextNode(graph, trigger.id, "next");
  await act.recordStep({ ...ctx, nodeId: trigger.id, port: "next", next: current ?? null, entered: true });

  try {
    for (let steps = 0; current && steps < MAX_STEPS; steps++) {
      const node: JourneyNode = byId.get(current)!;
      const port = await runNode(node, input, ctx, {
        waitFor: async (eventType: string, timeoutMs: number) => {
          waitingFor = eventType;
          received = undefined;
          const workflowId = workflowInfo().workflowId;
          await act.registerWait({ workflowId, brand: input.brand, playerExternalId: input.playerExternalId, eventType, timeoutMs });
          const happened = await condition(() => received !== undefined, timeoutMs);
          await act.clearWait(workflowId);
          waitingFor = undefined;
          return happened;
        },
      });
      const next = port ? nextNode(graph, node.id, port) : undefined;
      await act.recordStep({ ...ctx, nodeId: node.id, port: port ?? "", next: next ?? null, entered: false });
      current = next;
    }
    await act.finishRun({ runId: input.runId, status: "completed" });
  } catch (err) {
    await act.finishRun({ runId: input.runId, status: "failed" });
    throw err;
  }
}

type Ctx = { runId: string; versionId: number; journeyId: number; brand: string; playerId: number; playerExternalId: string };

async function runNode(
  node: JourneyNode,
  input: JourneyRunInput,
  ctx: Ctx,
  helpers: { waitFor: (eventType: string, timeoutMs: number) => Promise<boolean> },
): Promise<string | undefined> {
  // Configs were validated at publish time (validateJourney).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = node.config as Record<string, any>;
  switch (node.type) {
    case "send_email":
    case "send_sms":
    case "send_push":
    case "send_popup":
    case "send_inbox":
      await act.sendMessage({ ...ctx, nodeId: node.id, nodeType: node.type, config: node.config, event: input.event ?? {} });
      return "next";
    case "delay":
      await sleep(durationMs(c.amount, c.unit));
      return "next";
    case "wait_until":
      await sleep(await act.msUntilLocalTime({ playerId: input.playerId, time: c.time }));
      return "next";
    case "wait_event":
      return (await helpers.waitFor(c.eventType, Number(c.timeoutHours) * 3_600_000)) ? "event" : "timeout";
    case "split": {
      const branches = c.branches as { id: string; percent: number }[];
      const branch = pickBranch(branches, `${workflowInfo().workflowId}:${node.id}`);
      await act.setVariant({ runId: input.runId, variant: branch ?? "" });
      return branch;
    }
    case "check_profile":
      return (await act.checkProfile({ brand: input.brand, playerId: input.playerId, definition: c.definition })) ? "yes" : "no";
    case "add_tag":
    case "remove_tag":
      await act.changeTag({ playerId: input.playerId, tag: c.tag, add: node.type === "add_tag" });
      return "next";
    case "webhook":
      await external.callWebhook({ ...ctx, nodeId: node.id, url: c.url, method: c.method, event: input.event ?? {} }).catch(() => undefined);
      return "next";
    case "grant_bonus":
      return (await act.grantBonus({ ...ctx, nodeId: node.id, bonusTemplateId: c.bonusTemplateId, cost: c.cost, dailyBudget: c.dailyBudget })) ? "granted" : "rejected";
    case "goal":
      await act.markGoal({ runId: input.runId, name: c.name });
      return "next";
    case "stop":
      return undefined;
    default:
      return "next";
  }
}

/** Scheduled campaign: enters every current member of the journey's segment. */
export async function journeyBroadcast(input: { journeyId: number }): Promise<number> {
  return broadcast.enterSegmentMembers({ journeyId: input.journeyId });
}

/** Periodic: recompute segments used by "entered segment" journeys and start runs for new members. */
export async function segmentEntryRefresh(): Promise<number> {
  return broadcast.refreshSegmentEntryJourneys();
}
