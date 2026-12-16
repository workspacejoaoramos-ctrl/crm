import { z } from "zod";
import { CHANNELS } from "@crm/core";

/**
 * Segment definitions are JSON trees built by the back office. Every field is whitelisted
 * here and compiled to parameterized SQL, so a definition can never inject SQL.
 */

export const NUMBER_FIELDS = {
  deposit_count: "Número de depósitos",
  deposit_total: "Total depositado",
  withdrawal_count: "Número de retiros",
  withdrawal_total: "Total retirado",
  bet_count: "Número de apuestas",
  bet_total: "Total apostado",
  win_total: "Total ganado",
} as const;

export const DATE_FIELDS = {
  registered_at: "Fecha de registro",
  last_login_at: "Último inicio de sesión",
  first_deposit_at: "Primer depósito",
  last_deposit_at: "Último depósito",
  last_bet_at: "Última apuesta",
} as const;

export const TEXT_FIELDS = {
  country: "País",
  locale: "Idioma",
  timezone: "Zona horaria",
  rg_status: "Juego responsable",
} as const;

const numberOp = z.enum(["eq", "neq", "gt", "gte", "lt", "lte"]);
const scalar = z.union([z.string(), z.number(), z.boolean()]);

export const conditionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("number"),
    field: z.enum(Object.keys(NUMBER_FIELDS) as [keyof typeof NUMBER_FIELDS]),
    op: numberOp,
    value: z.number(),
  }),
  z.object({
    kind: z.literal("date"),
    field: z.enum(Object.keys(DATE_FIELDS) as [keyof typeof DATE_FIELDS]),
    op: z.enum(["within_last_days", "not_within_last_days", "before", "after", "is_empty", "is_not_empty"]),
    /** Days for within_*, ISO date for before/after. */
    value: z.union([z.number().int().positive(), z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
  }),
  z.object({
    kind: z.literal("text"),
    field: z.enum(Object.keys(TEXT_FIELDS) as [keyof typeof TEXT_FIELDS]),
    op: z.enum(["eq", "neq", "in", "not_in"]),
    value: z.union([z.string(), z.array(z.string()).min(1)]),
  }),
  z.object({ kind: z.literal("tag"), op: z.enum(["has", "not_has"]), value: z.string().min(1) }),
  z.object({
    kind: z.literal("attribute"),
    key: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
    op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "exists", "not_exists"]),
    value: scalar.optional(),
  }),
  z.object({ kind: z.literal("consent"), channel: z.enum(CHANNELS), granted: z.boolean() }),
  z.object({
    kind: z.literal("activity"),
    /** Event type to aggregate, e.g. casino_bet. Rolled-back events are excluded. */
    eventType: z.string().min(1),
    metric: z.enum(["count", "sum"]),
    windowDays: z.number().int().positive().max(1080),
    op: numberOp,
    value: z.number(),
  }),
  z.object({ kind: z.literal("segment"), op: z.enum(["in", "not_in"]), segmentId: z.number().int().positive() }),
]);

export type Condition = z.infer<typeof conditionSchema>;

export interface Group {
  kind: "group";
  combinator: "and" | "or";
  negate?: boolean;
  conditions: (Condition | Group)[];
}

export const MAX_DEPTH = 10;

export const groupSchema: z.ZodType<Group> = z.lazy(() =>
  z.object({
    kind: z.literal("group"),
    combinator: z.enum(["and", "or"]),
    negate: z.boolean().optional(),
    conditions: z.array(z.union([conditionSchema, groupSchema])),
  }),
);

export function parseDefinition(input: unknown): Group {
  const def = groupSchema.parse(input);
  const depth = (g: Group): number =>
    1 + Math.max(0, ...g.conditions.map((c) => (c.kind === "group" ? depth(c) : 0)));
  if (depth(def) > MAX_DEPTH) throw new Error(`Segment nesting deeper than ${MAX_DEPTH} levels`);
  return def;
}

export function activityConditions(g: Group): Extract<Condition, { kind: "activity" }>[] {
  return g.conditions.flatMap((c) => (c.kind === "group" ? activityConditions(c) : c.kind === "activity" ? [c] : []));
}
