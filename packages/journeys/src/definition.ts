import { z } from "zod";
import { groupSchema } from "@crm/segments";
import { NODE_TYPES, isTrigger, nextNode, outputPorts, type JourneyGraph, type NodeType } from "./graph.js";

/** Required text with the same Spanish message whether the field is missing or empty. */
const required = (message: string) => z.string({ error: message }).min(1, message);
const positive = (message: string) => z.number({ error: message }).positive(message);

const content = {
  category: z.enum(["marketing", "operational"]).default("marketing"),
  text: required("El mensaje no puede estar vacío"),
};
const propertyFilter = z.object({
  key: z.string().min(1),
  op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte"]),
  value: z.union([z.string(), z.number(), z.boolean()]),
});

/** Config schema per node type. Messages are in Spanish: the editor shows them to the analyst. */
export const NODE_CONFIG: Record<NodeType, z.ZodType> = {
  trigger_event: z.object({
    eventType: required("Elige un evento"),
    filters: z.array(propertyFilter).default([]),
    /** Only players in this segment enter. */
    segmentId: z.number().int().positive().optional(),
  }),
  trigger_segment_entry: z.object({ segmentId: z.number({ error: "Elige un segmento" }).int().positive() }),
  trigger_schedule: z.object({
    segmentId: z.number({ error: "Elige un segmento" }).int().positive(),
    /** Cron in the brand's time zone, e.g. "0 10 * * 1" (Mondays 10:00). */
    cron: z.string().regex(/^(\S+\s+){4}\S+$/, "Expresión cron inválida"),
  }),
  send_email: z.object({ ...content, subject: required("Falta el asunto"), html: z.string().optional() }),
  send_sms: z.object({ ...content, text: required("El mensaje no puede estar vacío").max(600, "Máximo 600 caracteres") }),
  send_push: z.object({ ...content, title: required("Falta el título") }),
  send_popup: z.object({ ...content, title: required("Falta el título") }),
  send_inbox: z.object({ ...content, title: required("Falta el título") }),
  delay: z.object({ amount: positive("Debe ser mayor que cero"), unit: z.enum(["minutes", "hours", "days"]) }),
  wait_until: z.object({
    /** Local time of day in the player's time zone, HH:MM. */
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa el formato HH:MM"),
  }),
  wait_event: z.object({
    eventType: required("Elige un evento"),
    timeoutHours: positive("Debe ser mayor que cero").max(24 * 90),
  }),
  split: z.object({
    branches: z
      .array(z.object({ id: z.string().min(1), label: z.string().min(1), percent: z.number().int().min(0).max(100), control: z.boolean().default(false) }))
      .min(2, "Al menos dos ramas")
      .refine((b) => b.reduce((s, x) => s + x.percent, 0) === 100, "Los porcentajes deben sumar 100"),
  }),
  check_profile: z.object({ definition: groupSchema }),
  add_tag: z.object({ tag: required("Escribe la etiqueta").max(50) }),
  remove_tag: z.object({ tag: required("Escribe la etiqueta").max(50) }),
  webhook: z.object({ url: z.url("URL inválida"), method: z.enum(["POST", "PUT"]).default("POST") }),
  grant_bonus: z.object({
    /** Bonus template configured in the operator's platform. */
    bonusTemplateId: required("Elige el bono"),
    /** Estimated cost per grant, in MXN, counted against the daily budget. */
    cost: positive("Debe ser mayor que cero"),
    /** Max MXN granted by this node per day (brand time zone). */
    dailyBudget: positive("Debe ser mayor que cero"),
  }),
  goal: z.object({ name: required("Nombra la conversión") }),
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
  message: string;
}

/**
 * Checks a journey before it can be published. Errors block publishing; warnings are shown.
 * Compliance is enforced again at send time by the dispatcher; these checks catch mistakes early.
 */
export function validateJourney(input: unknown): { graph: JourneyGraph; issues: ValidationIssue[] } {
  const graph = graphSchema.parse(input) as JourneyGraph;
  const issues: ValidationIssue[] = [];
  const err = (message: string, nodeId?: string) => issues.push({ severity: "error", message, nodeId });
  const warn = (message: string, nodeId?: string) => issues.push({ severity: "warning", message, nodeId });
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  if (byId.size !== graph.nodes.length) err("Hay nodos con el mismo id");
  const triggers = graph.nodes.filter((n) => isTrigger(n.type));
  if (triggers.length === 0) err("La jornada necesita un disparador");
  if (triggers.length > 1) err("Solo se permite un disparador por jornada");

  for (const node of graph.nodes) {
    const r = NODE_CONFIG[node.type].safeParse(node.config);
    if (!r.success) for (const i of r.error.issues) err(i.message, node.id);
    else node.config = r.data as Record<string, unknown>;
  }

  for (const e of graph.edges) {
    const source = byId.get(e.source);
    if (!source || !byId.has(e.target)) err("Conexión con un nodo inexistente");
    else if (!outputPorts(source).includes(e.sourcePort)) err(`Salida "${e.sourcePort}" no existe`, source.id);
    if (byId.get(e.target) && isTrigger(byId.get(e.target)!.type)) err("Nada puede conectarse a un disparador", e.target);
  }
  const seen = new Set<string>();
  for (const e of graph.edges) {
    const k = `${e.source}:${e.sourcePort}`;
    if (seen.has(k)) err("Una salida solo puede tener una conexión", e.source);
    seen.add(k);
  }

  const trigger = triggers[0];
  if (trigger) {
    // Reachability and cycles (a cycle could loop a player forever).
    const reachable = new Set<string>();
    const visit = (id: string, path: Set<string>) => {
      if (path.has(id)) {
        err("La jornada tiene un ciclo", id);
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
    for (const n of graph.nodes) if (!reachable.has(n.id)) warn("Nodo desconectado: nunca se ejecutará", n.id);
    if (!nextNode(graph, trigger.id, "next")) err("Conecta el disparador al primer paso", trigger.id);

    // Same rule as the market leaders: a scheduled campaign cannot open with a popup, the player is probably offline.
    const first = byId.get(nextNode(graph, trigger.id, "next") ?? "");
    if (trigger.type !== "trigger_event" && first?.type === "send_popup") {
      err("Un popup no puede ser el primer paso de una campaña programada o por segmento: el jugador puede estar desconectado", first.id);
    }
  }

  // An unconnected output simply ends the journey, except on splits where it is usually a mistake.
  for (const n of graph.nodes) {
    if (n.type === "split" && outputPorts(n).some((p) => !nextNode(graph, n.id, p))) {
      warn("Rama sin conexión: los jugadores de esa rama salen de la jornada", n.id);
    }
  }

  const sends = graph.nodes.filter((n) => n.type.startsWith("send_"));
  if (sends.length === 0) warn("La jornada no envía ningún mensaje");
  if (graph.nodes.some((n) => n.type === "grant_bonus")) {
    warn("Bono: confirma que los términos del bono aparecen en el mensaje (rollover, vigencia)");
  }

  return { graph, issues };
}

