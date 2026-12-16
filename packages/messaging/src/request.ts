import { z } from "zod";
import { CHANNELS } from "@crm/core";

/**
 * A request to send one message to one player. Produced by journeys, manual sends or the API.
 * Only the dispatcher turns requests into provider calls.
 */
export const sendRequestSchema = z
  .object({
    /** Same key twice = one message. E.g. `${journeyRunId}:${nodeId}`. */
    idempotencyKey: z.string().min(1).max(200),
    brand: z.string().min(1),
    playerId: z.string().min(1),
    channel: z.enum(CHANNELS),
    /** marketing goes through every compliance rule; operational (e.g. password reset) skips consent and window. */
    category: z.enum(["marketing", "operational"]),
    content: z.object({
      subject: z.string().max(300).optional(),
      /** Liquid templates; variables: player.*, event.*, brand.* */
      html: z.string().optional(),
      text: z.string().min(1),
    }),
    /** Extra variables, e.g. the triggering event. */
    data: z.record(z.string(), z.unknown()).default({}),
    source: z.object({ kind: z.enum(["journey", "manual", "api"]), ref: z.string().optional() }).default({ kind: "api" }),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.channel === "email" && !r.content.subject) {
      ctx.addIssue({ code: "custom", path: ["content", "subject"], message: "subject is required for email" });
    }
  });

export type SendRequest = z.infer<typeof sendRequestSchema>;
