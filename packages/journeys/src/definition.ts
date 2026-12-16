import { z } from "zod";
import { groupSchema } from "@crm/segments";
import { isIssueCode, issueMessageEs, type IssueCode } from "./messages.js";
import { NODE_TYPES, isTrigger, nextNode, outputPorts, type JourneyGraph, type NodeType } from "./graph.js";

/** Required text with the same issue code whether the field is missing or empty. Messages are issue codes (messages.ts). */
const required = (code: IssueCode) => z.string({ error: code }).min(1, code);
const positive = (code: IssueCode) => z.number({ error: code }).positive(code);

const content = {
  category: z.enum(["marketing", "operational"]).default("marketing"),
  text: required("message_empty"),
};
const propertyFilter = z.object({
  key: z.string().min(1),
  op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte"]),
  value: z.union([z.string(), z.number(), z.boolean()]),
});

/** Config schema per node type. Custom messages are issue codes, translated by the client. */
export const NODE_CONFIG: Record<NodeType, z.ZodType> = {
  trigger_event: z.object({
    eventType: required("choose_event"),
    filters: z.array(propertyFilter).default([]),
    /** Only players in this segment enter. */
    segmentId: z.number().int().positive().optional(),
  }),
  trigger_segment_entry: z.object({ segmentId: z.number({ error: "choose_segment" }).int().positive() }),
  trigger_schedule: z.object({
    segmentId: z.number({ error: "choose_segment" }).int().positive(),
    /** Cron in the brand's time zone, e.g. "0 10 * * 1" (Mondays 10:00). */
    cron: z.string().regex(/^(\S+\s+){4}\S+$/, "invalid_cron"),
  }),
  send_email: z.object({ ...content, subject: required("subject_missing"), html: z.string().optional() }),
  send_sms: z.object({ ...content, text: required("message_empty").max(600, "sms_too_long") }),
  send_push: z.object({ ...content, title: required("title_missing") }),
  send_popup: z.object({ ...content, title: required("title_missing") }),
  send_inbox: z.object({ ...content, title: required("title_missing") }),
  delay: z.object({ amount: positive("must_be_positive"), unit: z.enum(["minutes", "hours", "days"]) }),
  wait_until: z.object({
    /** Local time of day in the player's time zone, HH:MM. */
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "time_format"),
  }),
  wait_event: z.object({
    eventType: required("choose_event"),
    timeoutHours: positive("must_be_positive").max(24 * 90),
  }),
  split: z.object({
    branches: z
      .array(z.object({ id: z.string().min(1), label: z.string().min(1), percent: z.number().int().min(0).max(100), control: z.boolean().default(false) }))
      .min(2, "min_two_branches")
      .refine((b) => b.reduce((s, x) => s + x.percent, 0) === 100, "split_sum_100"),
  }),
  check_profile: z.object({ definition: groupSchema }),
  add_tag: z.object({ tag: required("tag_missing").max(50) }),
  remove_tag: z.object({ tag: required("tag_missing").max(50) }),
  webhook: z.object({ url: z.url("invalid_url"), method: z.enum(["POST", "PUT"]).default("POST") }),
  grant_bonus: z.object({
    /** Bonus template configured in the operator's platform. */
    bonusTemplateId: required("choose_bonus"),
    /** Estimated cost per grant, in MXN, counted against the daily budget. */
    cost: positive("must_be_positive"),
    /** Max MXN granted by this node per day (brand time zone). */
    dailyBudget: positive("must_be_positive"),
  }),
  goal: z.object({ name: required("goal_name_missing") }),
  stop: z.object({}),
};

export const journeySettingsSchema = z.object({
  /** once: a player enters at most once; always: every trigger; cooldown: again after N days. */
  reentry: z.enum(["once", "always", "cooldown"]).default("once"),
  cooldownDays: z.number().int().positive().optional(),
  /** Conversion measured when this event happens within the window after entering. */
  goal: z.object({ eventType: z.string().min(1), windowDays: z.number().int().positive().max(90) }).optional(),
});
export type JourneySettings = z.infer<typeof journeySettingsSchema>;

export const graphSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string().min(1).max(64),
      type: z.enum(NODE_TYPES),
      position: z.object({ x: z.number(), y: z.number() }).optional(),
      config: z.record(z.string(), z.unknown()).default({}),
    }),
  ),
  edges: z.array(z.object({ id: z.string().min(1), source: z.string(), sourcePort: z.string(), target: z.string() })),
});

export interface ValidationIssue {
  nodeId?: string;
  severity: "error" | "warning";
  code: IssueCode;
  params?: Record<string, string>;
  /** Spanish text of the code, for clients that do not translate. */
  message: string;
}

/**
 * Checks a journey before it can be published. Errors block publishing; warnings are shown.
 * Compliance is enforced again at send time by the dispatcher; these checks catch mistakes early.
 */
export function validateJourney(input: unknown): { graph: JourneyGraph; issues: ValidationIssue[] } {
  const graph = graphSchema.parse(input) as JourneyGraph;
  const issues: ValidationIssue[] = [];
  const push = (severity: ValidationIssue["severity"], code: IssueCode, nodeId?: string, params?: Record<string, string>) =>
    issues.push({ severity, code, message: issueMessageEs(code, params), ...(params ? { params } : {}), ...(nodeId ? { nodeId } : {}) });
  const err = (code: IssueCode, nodeId?: string, params?: Record<string, string>) => push("error", code, nodeId, params);
  const warn = (code: IssueCode, nodeId?: string) => push("warning", code, nodeId);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  if (byId.size !== graph.nodes.length) err("duplicate_node_id");
  const triggers = graph.nodes.filter((n) => isTrigger(n.type));
  if (triggers.length === 0) err("trigger_missing");
  if (triggers.length > 1) err("trigger_multiple");

  for (const node of graph.nodes) {
    const r = NODE_CONFIG[node.type].safeParse(node.config);
    if (!r.success) for (const i of r.error.issues) err(isIssueCode(i.message) ? i.message : "invalid_config", node.id);
    else node.config = r.data as Record<string, unknown>;
  }

  for (const e of graph.edges) {
    const source = byId.get(e.source);
    if (!source || !byId.has(e.target)) err("edge_unknown_node");
    else if (!outputPorts(source).includes(e.sourcePort)) err("unknown_port", source.id, { port: e.sourcePort });
    if (byId.get(e.target) && isTrigger(byId.get(e.target)!.type)) err("edge_into_trigger", e.target);
  }
  const seen = new Set<string>();
  for (const e of graph.edges) {
    const k = `${e.source}:${e.sourcePort}`;
    if (seen.has(k)) err("port_multiple_edges", e.source);
    seen.add(k);
  }

  const trigger = triggers[0];
  if (trigger) {
    // Reachability and cycles (a cycle could loop a player forever).
    const reachable = new Set<string>();
    const visit = (id: string, path: Set<string>) => {
      if (path.has(id)) {
        err("cycle", id);
        return;
      }
      if (reachable.has(id)) return;
      reachable.add(id);
      const node = byId.get(id);
      if (!node) return;
      const next = new Set(path).add(id);
      for (const port of outputPorts(node)) {
        const t = nextNode(graph, id, port);
        if (t) visit(t, next);
      }
    };
    visit(trigger.id, new Set());
    for (const n of graph.nodes) if (!reachable.has(n.id)) warn("node_unreachable", n.id);
    if (!nextNode(graph, trigger.id, "next")) err("trigger_unconnected", trigger.id);

    // Same rule as the market leaders: a scheduled campaign cannot open with a popup, the player is probably offline.
    const first = byId.get(nextNode(graph, trigger.id, "next") ?? "");
    if (trigger.type !== "trigger_event" && first?.type === "send_popup") {
      err("popup_first_step", first.id);
    }
  }

  // An unconnected output simply ends the journey, except on splits where it is usually a mistake.
  for (const n of graph.nodes) {
    if (n.type === "split" && outputPorts(n).some((p) => !nextNode(graph, n.id, p))) {
      warn("split_branch_unconnected", n.id);
    }
  }

  const sends = graph.nodes.filter((n) => n.type.startsWith("send_"));
  if (sends.length === 0) warn("no_messages");
  if (graph.nodes.some((n) => n.type === "grant_bonus")) {
    warn("bonus_terms");
  }

  return { graph, issues };
}

