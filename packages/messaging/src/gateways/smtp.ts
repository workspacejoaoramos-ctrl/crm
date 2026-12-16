import nodemailer from "nodemailer";
import type { Gateway } from "./types.js";

/** SMTP works with Mailpit locally and with SES, SendGrid or Mailgun SMTP relays in production. */
export function smtpGateway(opts: { url: string; from: string }): Gateway {
  const transport = nodemailer.createTransport(opts.url);
  return {
    id: "smtp",
    channel: "email",
    async send(m) {
      const info = await transport.sendMail({
        from: opts.from,
        to: m.to,
        subject: m.subject,
        text: m.text,
        html: m.html,
        headers: m.headers,
      });
      return { providerMessageId: info.messageId };
    },
  };
}
