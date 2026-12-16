import type { Channel } from "@crm/core";
import { nextAllowedTime, type SendWindow } from "./quiet-hours.js";
import type { SendRequest } from "./request.js";

export type BlockReason =
  | "channel_paused"
  | "channel_not_supported"
  | "player_not_found"
  | "responsible_gaming"
  | "no_consent"
  | "suppressed"
  | "missing_contact"
  | "contact_undeliverable"
  | "missing_permit"
  | "frequency_cap"
  | "min_interval"
  | "global_cap";

export interface PolicyContext {
  now: Date;
  request: Pick<SendRequest, "channel" | "category">;
  supportedChannels: readonly Channel[];
  brand: {
    pausedChannels: string[];
    consentMode: "opt_in" | "opt_out";
    window: SendWindow;
    segobPermit: string | null;
  };
  player: null | {
    timezone: string;
    rgStatus: "none" | "self_exclusion" | "cooling_off";
    rgUntil: Date | null;
  };
  contact: { address: string | null; status: string };
  /** Current consent for the channel; undefined when the player never answered. */
  consent: boolean | undefined;
  /** The contact is on a suppression list (REPEP, unsubscribe, complaint). */
  suppressed: boolean;
}

export type PolicyDecision =
  | { decision: "allow" }
  | { decision: "block"; reasons: BlockReason[] }
  | { decision: "defer"; sendAfter: Date };

const UNDELIVERABLE = new Set(["bounced", "complained", "invalid"]);

/**
 * Compliance rules every message must pass before reaching a provider. Pure function: the
 * dispatcher loads the context and records the decision. All failing rules are reported, so
 * campaign reports can say exactly why each player was not contacted.
 */
export function evaluatePolicy(ctx: PolicyContext): PolicyDecision {
  const reasons: BlockReason[] = [];
  const marketing = ctx.request.category === "marketing";
  const { channel } = ctx.request;

  if (ctx.brand.pausedChannels.includes(channel) || ctx.brand.pausedChannels.includes("*")) reasons.push("channel_paused");
  if (!ctx.supportedChannels.includes(channel)) reasons.push("channel_not_supported");
  if (!ctx.player) return { decision: "block", reasons: [...reasons, "player_not_found"] };

  if (marketing) {
    const rgActive = ctx.player.rgStatus !== "none" && (ctx.player.rgUntil === null || ctx.player.rgUntil > ctx.now);
    if (rgActive) reasons.push("responsible_gaming");
    const consented = ctx.brand.consentMode === "opt_in" ? ctx.consent === true : ctx.consent !== false;
    if (!consented) reasons.push("no_consent");
    if (ctx.suppressed) reasons.push("suppressed");
    if (!ctx.brand.segobPermit) reasons.push("missing_permit");
  }

  if (!ctx.contact.address) reasons.push("missing_contact");
  else if (UNDELIVERABLE.has(ctx.contact.status)) reasons.push("contact_undeliverable");

  if (reasons.length) return { decision: "block", reasons };

  if (marketing) {
    const allowedAt = nextAllowedTime(ctx.now, ctx.player.timezone, ctx.brand.window);
    if (allowedAt > ctx.now) return { decision: "defer", sendAfter: allowedAt };
  }
  return { decision: "allow" };
}
