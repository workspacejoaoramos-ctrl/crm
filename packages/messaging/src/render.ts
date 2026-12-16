import { Liquid } from "liquidjs";
import type { Channel } from "@crm/core";
import { legalFooter, type BrandLegal } from "./footer.js";

// strictFilters catches typos in templates; missing variables render empty (players often lack fields).
const engine = new Liquid({ strictFilters: true, ownPropertyOnly: true, cache: 1000 });

export interface RenderInput {
  channel: Channel;
  category: "marketing" | "operational";
  content: { subject?: string; html?: string; text: string };
  variables: Record<string, unknown>;
  brand: BrandLegal;
  unsubscribeUrl?: string;
}

export interface RenderedMessage {
  subject?: string;
  html?: string;
  text: string;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Renders the Liquid content and appends the legal footer to marketing messages. The footer is
 * added by the system, never by the template author, so it cannot be forgotten or edited away.
 */
export async function renderMessage(input: RenderInput): Promise<RenderedMessage> {
  const render = (tpl: string | undefined) =>
    tpl === undefined ? Promise.resolve(undefined) : (engine.parseAndRender(tpl, input.variables) as Promise<string>);
  const [subject, html, text] = await Promise.all([render(input.content.subject), render(input.content.html), render(input.content.text)]);
  const out: RenderedMessage = { subject: subject?.trim(), html, text: text! };

  if (input.category !== "marketing") return out;

  const footer = legalFooter(input.brand, input.channel);
  const unsubscribeText = input.unsubscribeUrl ? `\nPara dejar de recibir estos mensajes: ${input.unsubscribeUrl}` : "";
  out.text = `${out.text}\n\n${footer}${unsubscribeText}`;
  if (out.html !== undefined) {
    const unsubscribeHtml = input.unsubscribeUrl
      ? ` <a href="${escapeHtml(input.unsubscribeUrl)}">Cancelar suscripción</a>`
      : "";
    const block = `<div style="margin-top:24px;font-size:12px;color:#555" data-crm-legal>${escapeHtml(footer)}${unsubscribeHtml}</div>`;
    out.html = out.html.includes("</body>") ? out.html.replace("</body>", `${block}</body>`) : `${out.html}${block}`;
  }
  return out;
}
