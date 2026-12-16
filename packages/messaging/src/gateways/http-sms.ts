import type { Gateway } from "./types.js";

/**
 * ASSUMPTION: the Mexican SMS aggregator is not chosen yet (Twilio forbids gambling content in
 * Mexico). This generic adapter POSTs JSON to a configurable URL; a provider-specific adapter
 * replaces it once the aggregator and its API are known.
 */
export function httpSmsGateway(opts: { url: string; token?: string; sender: string }): Gateway {
  return {
    id: "http-sms",
    channel: "sms",
    async send(m) {
      const res = await fetch(opts.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
        body: JSON.stringify({ from: opts.sender, to: m.to, text: m.text, reference: String(m.messageId) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`SMS provider returned ${res.status}`);
      const body = (await res.json().catch(() => ({}))) as { id?: string };
      return { providerMessageId: body.id };
    },
  };
}
