import type { Channel } from "@crm/core";
import type { Gateway } from "./types.js";

/** Development gateway: prints instead of sending. Never configure it in production. */
export function logGateway(channel: Channel, sink: (line: string) => void = console.log): Gateway {
  return {
    id: `log-${channel}`,
    channel,
    async send(m) {
      sink(JSON.stringify({ gateway: `log-${channel}`, to: m.to, subject: m.subject, text: m.text }));
      return { providerMessageId: `log-${m.messageId}` };
    },
  };
}
