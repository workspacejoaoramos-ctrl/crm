import type { Channel } from "@crm/core";
import type { RenderedMessage } from "../render.js";

export interface OutboundMessage extends RenderedMessage {
  messageId: number;
  to: string;
  headers?: Record<string, string>;
}

export interface GatewayResult {
  providerMessageId?: string;
}

/** One adapter per provider. Swapping SES for SendGrid, or one SMS aggregator for another, is configuration. */
export interface Gateway {
  readonly id: string;
  readonly channel: Channel;
  send(message: OutboundMessage): Promise<GatewayResult>;
}
