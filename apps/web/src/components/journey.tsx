import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import type { NodeCatalog } from "../lib/api";
import { CHANNEL_LABELS, eventLabel, fmtNum } from "../lib/labels";
import { Glyph } from "./Glyph";

export interface NodeData extends Record<string, unknown> {
  type: string;
  config: Record<string, unknown>;
  catalog: NodeCatalog;
  stats?: { entered: number; waiting: number; exits: Record<string, number> };
  hasError?: boolean;
  segmentName?: (id: number) => string | undefined;
}
export type JourneyFlowNode = Node<NodeData, "journey">;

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

export function portLabel(type: string, port: string, config: Record<string, unknown>, catalog: NodeCatalog): string {
  if (type === "split") return ((config.branches as { id: string; label: string }[] | undefined) ?? []).find((b) => b.id === port)?.label ?? port;
  return catalog[type]?.ports?.[port] ?? "";
}

const UNIT: Record<string, [string, string]> = { minutes: ["minuto", "minutos"], hours: ["hora", "horas"], days: ["día", "días"] };

/** One-line description of what the node is set to do, shown on the canvas. */
export function summarize(type: string, c: Record<string, unknown>, segmentName?: (id: number) => string | undefined): string {
  switch (type) {
    case "trigger_event": {
      if (!c.eventType) return "Elige un evento";
      const filters = (c.filters as unknown[] | undefined)?.length ?? 0;
      return `${eventLabel(String(c.eventType))}${filters ? ` con ${filters} filtro${filters > 1 ? "s" : ""}` : ""}`;
    }
    case "trigger_segment_entry":
    case "trigger_schedule": {
      const name = c.segmentId ? (segmentName?.(Number(c.segmentId)) ?? `Segmento ${c.segmentId}`) : "Elige un segmento";
      return type === "trigger_schedule" ? `${name}, ${describeCron(String(c.cron ?? ""))}` : name;
    }
    case "send_email": return String(c.subject || "Sin asunto");
    case "send_sms": return String(c.text || "Sin texto");
    case "send_push":
    case "send_popup":
    case "send_inbox": return String(c.title || "Sin título");
    case "delay": {
      const n = Number(c.amount ?? 0);
      const u = UNIT[String(c.unit)] ?? ["", ""];
      return `${n} ${n === 1 ? u[0] : u[1]}`;
    }
    case "wait_until": return `Hasta las ${c.time ?? "--:--"} del jugador`;
    case "wait_event": return `${eventLabel(String(c.eventType || "…"))}, máx. ${c.timeoutHours ?? "?"} h`;
    case "split": return ((c.branches as { label: string; percent: number }[] | undefined) ?? []).map((b) => `${b.label} ${b.percent}%`).join(" / ");
    case "check_profile": {
      const n = ((c.definition as { conditions?: unknown[] } | undefined)?.conditions ?? []).length;
      return n ? `${n} condición${n > 1 ? "es" : ""}` : "Sin condiciones";
    }
    case "add_tag":
    case "remove_tag": return String(c.tag || "Sin etiqueta");
    case "webhook": return String(c.url || "Sin URL");
    case "grant_bonus": return c.bonusTemplateId ? `${c.bonusTemplateId}, tope ${fmtNum(Number(c.dailyBudget ?? 0))} MXN/día` : "Elige el bono";
    case "goal": return String(c.name || "Sin nombre");
    default: return "";
  }
}

function describeCron(cron: string): string {
  const m = cron.match(/^(\d+) (\d+) \* \* (\S+)$/);
  if (!m) return cron || "sin horario";
  const days: Record<string, string> = { "*": "todos los días", "1": "lunes", "2": "martes", "3": "miércoles", "4": "jueves", "5": "viernes", "6": "sábados", "0": "domingos", "1-5": "entre semana" };
  return `${days[m[3]!] ?? m[3]} ${m[2]!.padStart(2, "0")}:${m[1]!.padStart(2, "0")}`;
}

export function channelOf(type: string): string | undefined {
  return CHANNEL_LABELS[type.replace("send_", "")];
}

export function JourneyNodeView({ data, selected }: NodeProps<JourneyFlowNode>) {
  const meta = data.catalog[data.type];
  const ports = outputPorts(data.type, data.config);
  const isTrigger = data.type.startsWith("trigger_");
  const stats = data.stats;

  return (
    <div className={`jnode g-${meta?.group ?? "logic"}${selected ? " selected" : ""}${data.hasError ? " has-error" : ""}`}>
      {!isTrigger && <Handle type="target" position={Position.Top} />}
      <div className="jnode-head">
        <Glyph type={data.type} />
        <div style={{ minWidth: 0 }}>
          <div className="jnode-title">{meta?.label ?? data.type}</div>
          <div className="jnode-sub" title={summarize(data.type, data.config, data.segmentName)}>
            {summarize(data.type, data.config, data.segmentName)}
          </div>
        </div>
      </div>
      {stats && (
        <div className="jnode-live" aria-label="Contadores en vivo">
          <span>
            <b>{fmtNum(stats.entered)}</b>entraron
          </span>
          {stats.waiting > 0 && (
            <span className="waiting">
              <b>{fmtNum(stats.waiting)}</b>esperando
            </span>
          )}
        </div>
      )}
      {ports.length > 1 && (
        <div className="jnode-ports">
          {ports.map((p) => (
            <span key={p} className="jnode-port">
              {portLabel(data.type, p, data.config, data.catalog)}
              {stats && <em>{fmtNum(stats.exits[p] ?? 0)}</em>}
            </span>
          ))}
        </div>
      )}
      {ports.map((p, i) => (
        <Handle key={p} id={p} type="source" position={Position.Bottom} style={{ left: `${((i + 1) / (ports.length + 1)) * 100}%` }} />
      ))}
    </div>
  );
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
