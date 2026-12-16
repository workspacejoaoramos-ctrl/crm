import type { SegmentSummary } from "./api";
import { eventLabel, fmtNum } from "./labels";
import { t, tCount, tMaybe } from "../i18n";

/** Output ports, same rules as packages/journeys/src/graph.ts. */
export function outputPorts(type: string, config: Record<string, unknown>): string[] {
  switch (type) {
    case "stop": return [];
    case "wait_event": return ["event", "timeout"];
    case "check_profile": return ["yes", "no"];
    case "grant_bonus": return ["granted", "rejected"];
    case "split": return ((config.branches as { id: string }[] | undefined) ?? []).map((b) => b.id);
    default: return ["next"];
  }
}

export function portLabel(type: string, port: string, config: Record<string, unknown>): string {
  if (port === "next") return t("ports.next");
  if (type === "split") return ((config.branches as { id: string; label: string }[] | undefined) ?? []).find((b) => b.id === port)?.label ?? port;
  return tMaybe(`ports.${port}`) ?? port;
}

/** One-line description of what the node is set to do, shown on the canvas. */
export function summarize(type: string, c: Record<string, unknown>, segmentName?: (id: number) => string | undefined): string {
  switch (type) {
    case "trigger_event": {
      if (!c.eventType) return t("summary.chooseEvent");
      const filters = (c.filters as unknown[] | undefined)?.length ?? 0;
      return `${eventLabel(String(c.eventType))}${filters ? ` ${tCount("count.filters", filters)}` : ""}`;
    }
    case "trigger_segment_entry":
    case "trigger_schedule": {
      const name = c.segmentId ? (segmentName?.(Number(c.segmentId)) ?? t("summary.segment", { id: String(c.segmentId) })) : t("summary.chooseSegment");
      return type === "trigger_schedule" ? `${name}, ${describeCron(String(c.cron ?? ""))}` : name;
    }
    case "send_email": return String(c.subject || t("summary.noSubject"));
    case "send_sms": return String(c.text || t("summary.noText"));
    case "send_push":
    case "send_popup":
    case "send_inbox": return String(c.title || t("summary.noTitle"));
    case "delay": return tCount(`count.${String(c.unit ?? "days")}`, Number(c.amount ?? 0));
    case "wait_until": return t("summary.untilTime", { time: String(c.time ?? "--:--") });
    case "wait_event": return t("summary.waitEvent", { event: eventLabel(String(c.eventType || "…")), hours: String(c.timeoutHours ?? "?") });
    case "split": return ((c.branches as { label: string; percent: number }[] | undefined) ?? []).map((b) => `${b.label} ${b.percent}%`).join(" / ");
    case "check_profile": {
      const n = ((c.definition as { conditions?: unknown[] } | undefined)?.conditions ?? []).length;
      return n ? tCount("count.conditions", n) : t("summary.noConditions");
    }
    case "add_tag":
    case "remove_tag": return String(c.tag || t("summary.noTag"));
    case "webhook": return String(c.url || t("summary.noUrl"));
    case "grant_bonus": return c.bonusTemplateId ? t("summary.bonus", { id: String(c.bonusTemplateId), budget: fmtNum(Number(c.dailyBudget ?? 0)) }) : t("summary.chooseBonus");
    case "goal": return String(c.name || t("summary.noName"));
    default: return "";
  }
}

function describeCron(cron: string): string {
  const m = cron.match(/^(\d+) (\d+) \* \* (\S+)$/);
  if (!m) return cron || t("summary.noSchedule");
  const days: Record<string, string> = {
    "*": t("summary.everyDay"),
    "1-5": t("summary.weekdays"),
    "1": t("summary.mondays"),
    "2": t("summary.tuesdays"),
    "3": t("summary.wednesdays"),
    "4": t("summary.thursdays"),
    "5": t("summary.fridays"),
    "6": t("summary.saturdays"),
    "0": t("summary.sundays"),
  };
  return `${days[m[3]!] ?? m[3]} ${m[2]!.padStart(2, "0")}:${m[1]!.padStart(2, "0")}`;
}

export const DEFAULT_CONFIG: Record<string, Record<string, unknown>> = {
  trigger_event: { eventType: "deposit", filters: [] },
  trigger_segment_entry: {},
  trigger_schedule: { cron: "0 10 * * 1" },
  send_email: { category: "marketing", subject: "", text: "" },
  send_sms: { category: "marketing", text: "" },
  send_push: { category: "marketing", title: "", text: "" },
  send_popup: { category: "marketing", title: "", text: "" },
  send_inbox: { category: "marketing", title: "", text: "" },
  delay: { amount: 1, unit: "days" },
  wait_until: { time: "10:00" },
  wait_event: { eventType: "deposit", timeoutHours: 24 },
  split: { branches: [{ id: "a", label: "A", percent: 45 }, { id: "b", label: "B", percent: 45 }, { id: "control", label: "Control", percent: 10, control: true }] },
  check_profile: { definition: { kind: "group", combinator: "and", conditions: [] } },
  add_tag: { tag: "" },
  remove_tag: { tag: "" },
  webhook: { url: "", method: "POST" },
  grant_bonus: { bonusTemplateId: "", cost: 50, dailyBudget: 5000 },
  goal: { name: "" },
  stop: {},
};

/** Palette sections and node colours, close to how marketing CRMs group their flow activities. */
export type Tone = "comm" | "flow" | "profile" | "action" | "reward" | "convert" | "stop" | "start";
export function toneOf(type: string): Tone {
  if (type.startsWith("trigger_")) return "start";
  if (type.startsWith("send_")) return "comm";
  if (type === "check_profile" || type === "add_tag" || type === "remove_tag") return "profile";
  if (type === "webhook") return "action";
  if (type === "grant_bonus") return "reward";
  if (type === "goal") return "convert";
  if (type === "stop") return "stop";
  return "flow";
}
export const PALETTE: { section: "communication" | "profile" | "actions" | "rewards" | "flow"; types: string[] }[] = [
  { section: "communication", types: ["send_email", "send_sms", "send_push", "send_popup", "send_inbox"] },
  { section: "profile", types: ["check_profile", "add_tag", "remove_tag"] },
  { section: "actions", types: ["webhook"] },
  { section: "rewards", types: ["grant_bonus"] },
  { section: "flow", types: ["delay", "wait_until", "wait_event", "split", "goal", "stop"] },
];
export const TRIGGER_TYPES = ["trigger_event", "trigger_segment_entry", "trigger_schedule"] as const;

/** "Disparador: Depósito" style line under each campaign name. */
export function triggerLine(type: string | null, config: Record<string, unknown> | null, segments?: SegmentSummary[]): string {
  if (!type) return t("journeys.noTrigger");
  const segName = (id: number) => segments?.find((s) => s.id === id)?.name;
  if (type === "trigger_event") return config?.eventType ? eventLabel(String(config.eventType)) : t("summary.chooseEvent");
  return `${tMaybe(`journeys.${type}`) ?? type}: ${summarize(type, config ?? {}, segName)}`;
}

export function pct(n: number, d: number): string {
  return d ? `${((n / d) * 100).toFixed(2)}%` : "0.00%";
}
