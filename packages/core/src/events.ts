import { z } from "zod";

/**
 * Canonical event contract. Every source (REST, CDC, platform adapters) must be
 * converted to this shape before it reaches the CRM. Keep it small and stable:
 * adding optional fields is fine, renaming or removing fields is a breaking change.
 */

export const CORE_EVENT_TYPES = [
  "player_registered",
  "player_updated",
  "login",
  "deposit",
  "withdrawal",
  "casino_bet",
  "casino_win",
  "sports_bet",
  "sports_settlement",
  "consent_changed",
  "responsible_gaming",
] as const;

export type CoreEventType = (typeof CORE_EVENT_TYPES)[number];

/** Custom events let operators track anything else without a code change. */
const CUSTOM_EVENT_TYPE = /^custom\.[a-z0-9_]{1,64}$/;

export const CHANNELS = ["email", "sms", "push", "popup", "inbox"] as const;
export type Channel = (typeof CHANNELS)[number];

const isoTimestamp = z.iso.datetime({ offset: true, precision: undefined });

const ianaTimezone = z.string().refine(isValidTimezone, { message: "Invalid IANA time zone" });

const money = z.object({
  value: z.number().finite().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/).default("MXN"),
});

/** Profile fields an event may carry. Contact data is PII and stored apart. */
export const playerPatchSchema = z
  .object({
    email: z.email().nullable().optional(),
    phone: z
      .string()
      .regex(/^\+[1-9]\d{6,14}$/, "Phone must be E.164, e.g. +5215512345678")
      .nullable()
      .optional(),
    locale: z.string().min(2).max(10).optional(),
    timezone: ianaTimezone.optional(),
    country: z.string().regex(/^[A-Z]{2}$/).optional(),
    birthDate: z.iso.date().optional(),
    attributes: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export type PlayerPatch = z.infer<typeof playerPatchSchema>;

export const consentPropertiesSchema = z.object({
  channel: z.enum(CHANNELS),
  granted: z.boolean(),
  source: z.string().min(1).max(100),
});

export const responsibleGamingPropertiesSchema = z.object({
  /** self_exclusion and cooling_off block marketing; "lifted" clears the block. */
  status: z.enum(["self_exclusion", "cooling_off", "lifted"]),
  /** End of the block. Omit for an indefinite block. */
  until: isoTimestamp.optional(),
});

export const canonicalEventSchema = z
  .object({
    /** Idempotency key: unique per brand and event type. Usually the platform's transaction id. */
    transactionId: z.string().min(1).max(200),
    brand: z.string().regex(/^[a-z0-9_-]{1,50}$/),
    /** The player's id in the operator's platform. */
    playerId: z.string().min(1).max(100),
    type: z.string().refine((t) => (CORE_EVENT_TYPES as readonly string[]).includes(t) || CUSTOM_EVENT_TYPE.test(t), {
      message: "Unknown event type. Use a core type or custom.<name>",
    }),
    /** When it happened at the source, in UTC with milliseconds. */
    occurredAt: isoTimestamp,
    /** True when this event cancels an earlier one (e.g. a reversed deposit). */
    rollback: z.boolean().default(false),
    /** transactionId of the event being cancelled. Required when rollback is true. */
    rollbackOf: z.string().min(1).max(200).optional(),
    amount: money.optional(),
    properties: z.record(z.string(), z.unknown()).default({}),
    player: playerPatchSchema.optional(),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (e.rollback && !e.rollbackOf) {
      ctx.addIssue({ code: "custom", path: ["rollbackOf"], message: "rollbackOf is required when rollback is true" });
    }
    if (!e.rollback && e.rollbackOf) {
      ctx.addIssue({ code: "custom", path: ["rollback"], message: "rollback must be true when rollbackOf is set" });
    }
    const typed = PROPERTY_SCHEMAS[e.type as CoreEventType];
    if (typed && !e.rollback) {
      const r = typed.safeParse(e.properties);
      if (!r.success) {
        for (const issue of r.error.issues) {
          ctx.addIssue({ code: "custom", path: ["properties", ...issue.path.map(String)], message: issue.message });
        }
      }
    }
    if (MONETARY_TYPES.has(e.type) && !e.rollback && !e.amount) {
      ctx.addIssue({ code: "custom", path: ["amount"], message: `amount is required for ${e.type}` });
    }
  });

export type CanonicalEvent = z.infer<typeof canonicalEventSchema>;

const PROPERTY_SCHEMAS: Partial<Record<CoreEventType, z.ZodType>> = {
  consent_changed: consentPropertiesSchema,
  responsible_gaming: responsibleGamingPropertiesSchema,
};

export const MONETARY_TYPES: ReadonlySet<string> = new Set([
  "deposit",
  "withdrawal",
  "casino_bet",
  "casino_win",
  "sports_bet",
  "sports_settlement",
]);

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
