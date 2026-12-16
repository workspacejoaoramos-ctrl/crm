import type { Channel } from "@crm/core";
import { httpSmsGateway, logGateway, smtpGateway, type Gateway } from "@crm/messaging";

/** Builds the channel -> gateway map from environment variables. Unconfigured channels are not supported. */
export function gatewaysFromEnv(env: NodeJS.ProcessEnv): Partial<Record<Channel, Gateway>> {
  const gateways: Partial<Record<Channel, Gateway>> = {};

  switch (env.EMAIL_GATEWAY ?? "log") {
    case "smtp":
      gateways.email = smtpGateway({ url: required(env, "SMTP_URL"), from: required(env, "EMAIL_FROM") });
      break;
    case "log":
      gateways.email = logGateway("email");
      break;
    case "none":
      break;
    default:
      throw new Error(`Unknown EMAIL_GATEWAY: ${env.EMAIL_GATEWAY}`);
  }

  switch (env.SMS_GATEWAY ?? "log") {
    case "http":
      gateways.sms = httpSmsGateway({ url: required(env, "SMS_HTTP_URL"), token: env.SMS_HTTP_TOKEN, sender: required(env, "SMS_SENDER") });
      break;
    case "log":
      gateways.sms = logGateway("sms");
      break;
    case "none":
      break;
    default:
      throw new Error(`Unknown SMS_GATEWAY: ${env.SMS_GATEWAY}`);
  }

  return gateways;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
}
