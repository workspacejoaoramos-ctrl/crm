/**
 * Back-office API client. PLACEHOLDER auth: a shared token (VITE_ADMIN_TOKEN) until SSO exists.
 */
const TOKEN = import.meta.env.VITE_ADMIN_TOKEN ?? "dev-admin-token";

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: { error?: string; message?: string; issues?: Issue[] },
  ) {
    super(body.message ?? body.error ?? `Error ${status}`);
  }
}

export interface Issue {
  nodeId?: string;
  path?: string;
  severity?: "error" | "warning";
  /** Translatable code (see i18n "issues"); message is the Spanish fallback. */
  code?: string;
  params?: Record<string, string>;
  message: string;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/admin/v1${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${TOKEN}`, ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export interface Brand {
  id: string;
  name: string;
  segobPermit: string | null;
  defaultTimezone: string;
  consentMode: "opt_in" | "opt_out";
  sendWindow: { startHour: number; endHour: number; days: number[] };
  pausedChannels: string[];
  sendLimits: {
    minIntervalSeconds: number;
    player: Limit[];
    global: Limit[];
  };
  footerLong: string | null;
  footerShort: string | null;
}
export interface Limit {
  channel: string;
  windowSeconds: number;
  max: number;
}

export interface JourneySummary {
  id: number;
  name: string;
  description: string;
  status: "draft" | "active" | "paused" | "archived";
  updatedAt: string;
  activeVersion: number | null;
  createdAt: string;
  triggerType: string | null;
  triggerConfig: Record<string, unknown> | null;
  /** Sum of control-group branches of A/B splits, in percent. */
  controlPercent: number;
  entered: number;
  entered7d: number;
  converted7d: number;
  running: number;
  converted: number;
}

export interface GraphNode {
  id: string;
  type: string;
  position?: { x: number; y: number };
  config: Record<string, unknown>;
}
export interface GraphEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
}
export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}
export interface JourneySettings {
  reentry: "once" | "always" | "cooldown";
  cooldownDays?: number;
  goal?: { eventType: string; windowDays: number };
}
export interface Journey {
  id: number;
  name: string;
  description: string;
  status: JourneySummary["status"];
  graph: Graph;
  settings: JourneySettings;
  activeVersionId: number | null;
  activeVersion: number | null;
  createdAt: string;
}
export interface JourneyStats {
  versionId: number | null;
  nodes: Record<string, { entered: number; waiting: number; exits: Record<string, number> }>;
  variants: { variant: string; entered: number; converted: number }[];
  totals: { entered: number; running: number; completed: number; converted: number };
}
export type NodeCatalog = Record<string, { group: string; label: string; description: string; ports?: Record<string, string> }>;

export interface SegmentSummary {
  id: number;
  name: string;
  description: string;
  kind: string;
  memberCount: number;
  lastComputedAt: string | null;
}
export interface SegmentFields {
  number: { id: string; label: string }[];
  date: { id: string; label: string }[];
  text: { id: string; label: string }[];
  eventTypes: string[];
}

export interface PlayerRow {
  id: number;
  externalId: string;
  country: string | null;
  timezone: string | null;
  rgStatus: string;
  depositCount: number;
  depositTotal: string;
  lastLoginAt: string | null;
  registeredAt: string | null;
  tags: string[];
}
