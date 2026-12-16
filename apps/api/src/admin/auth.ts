import { timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

/**
 * PLACEHOLDER back-office auth: one shared bearer token from ADMIN_TOKEN.
 * Replace with SSO (Keycloak/Auth0/WorkOS), roles and audit log before any real use.
 */
export function adminAuth(token: string) {
  const expected = Buffer.from(token);
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const given = Buffer.from((req.headers.authorization ?? "").replace(/^Bearer /, ""));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  };
}
