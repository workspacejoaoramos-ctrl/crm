import { createHmac, timingSafeEqual } from "node:crypto";
import type { Channel } from "@crm/core";

export interface UnsubscribeClaims {
  brand: string;
  playerId: string;
  channel: Channel;
}

/** Stateless signed token for one-click unsubscribe links (RFC 8058, required by Gmail/Yahoo). */
export function signUnsubscribe(claims: UnsubscribeClaims, secret: string): string {
  const payload = Buffer.from(JSON.stringify([claims.brand, claims.playerId, claims.channel])).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyUnsubscribe(token: string, secret: string): UnsubscribeClaims | null {
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const [brand, playerId, channel] = JSON.parse(Buffer.from(payload, "base64url").toString()) as [string, string, Channel];
    return { brand, playerId, channel };
  } catch {
    return null;
  }
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url").slice(0, 32);
}
