/**
 * Dependency-free journey graph types and helpers. Imported by Temporal workflow code, which is
 * bundled in a deterministic sandbox: keep this file free of I/O, dates, randomness and imports.
 */

export interface JourneyNode {
  id: string;
  type: NodeType;
  position?: { x: number; y: number };
  config: Record<string, unknown>;
}

export interface JourneyEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
}

export interface JourneyGraph {
  nodes: JourneyNode[];
  edges: JourneyEdge[];
}

export const TRIGGER_TYPES = ["trigger_event", "trigger_segment_entry", "trigger_schedule"] as const;
export const SEND_TYPES = ["send_email", "send_sms", "send_push", "send_popup", "send_inbox"] as const;
export const NODE_TYPES = [
  ...TRIGGER_TYPES,
  ...SEND_TYPES,
  "delay",
  "wait_until",
  "wait_event",
  "split",
  "check_profile",
  "add_tag",
  "remove_tag",
  "webhook",
  "grant_bonus",
  "goal",
  "stop",
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export function isTrigger(type: string): boolean {
  return (TRIGGER_TYPES as readonly string[]).includes(type);
}

/** Output ports of a node. Split ports are its branch ids. */
export function outputPorts(node: JourneyNode): string[] {
  switch (node.type) {
    case "stop":
      return [];
    case "wait_event":
      return ["event", "timeout"];
    case "check_profile":
      return ["yes", "no"];
    case "grant_bonus":
      return ["granted", "rejected"];
    case "split":
      return ((node.config.branches as { id: string }[] | undefined) ?? []).map((b) => b.id);
    default:
      return ["next"];
  }
}

export function nextNode(graph: JourneyGraph, nodeId: string, port: string): string | undefined {
  return graph.edges.find((e) => e.source === nodeId && e.sourcePort === port)?.target;
}

/** FNV-1a: stable 0-99 bucket for traffic splits, so a replayed workflow takes the same branch. */
export function bucket(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100;
}

export function pickBranch(branches: { id: string; percent: number }[], key: string): string | undefined {
  const b = bucket(key);
  let acc = 0;
  for (const branch of branches) {
    acc += branch.percent;
    if (b < acc) return branch.id;
  }
  return branches[branches.length - 1]?.id;
}

export function durationMs(amount: number, unit: "minutes" | "hours" | "days"): number {
  return amount * { minutes: 60_000, hours: 3_600_000, days: 86_400_000 }[unit];
}
