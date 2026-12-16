import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { getAdapter, listAdapters, type CanonicalEvent } from "@crm/core";
import { sendRequestSchema, verifyUnsubscribe, type SendRequest } from "@crm/messaging";
import type { ClickHouseClient, Pool } from "@crm/db";
import type { Client as TemporalClient } from "@temporalio/client";
import { ZodError } from "zod";
import { adminAuth } from "./admin/auth.js";
import { brandRoutes } from "./admin/brands.js";
import { journeyRoutes } from "./admin/journeys.js";
import { playerRoutes } from "./admin/players.js";
import { segmentRoutes } from "./admin/segments.js";
import { ApiKeyResolver } from "./auth.js";
import { MAX_BATCH, validateBatch, type Publisher } from "./ingest.js";

export interface AppDeps {
  pool: Pool;
  publish: Publisher;
  publishSend: (requests: SendRequest[]) => Promise<void>;
  unsubscribeSecret: string;
  ch: ClickHouseClient;
  adminToken: string;
  /** Needed to schedule campaigns; null when Temporal is not reachable. */
  temporal: TemporalClient | null;
  logLevel?: string;
}

declare module "fastify" {
  interface FastifyRequest {
    brandId: string;
  }
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: { level: deps.logLevel ?? "info", redact: ["req.headers['x-api-key']", "req.headers.authorization"] },
    bodyLimit: 5 * 1024 * 1024,
  });
  const keys = new ApiKeyResolver(deps.pool);

  app.decorateRequest("brandId", "");

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply
        .code(400)
        .send({ error: "invalid_request", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    if ((err as { code?: string }).code === "23505") {
      return reply.code(409).send({ error: "conflict", message: "Ya existe un registro con ese nombre" });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? "internal_error" : (err as Error).message });
  });

  // Back-office API. Placeholder auth (see admin/auth.ts).
  app.register(
    async (admin) => {
      admin.addHook("preHandler", adminAuth(deps.adminToken));
      brandRoutes(admin, deps);
      segmentRoutes(admin, deps);
      playerRoutes(admin, deps);
      journeyRoutes(admin, deps);
    },
    { prefix: "/admin/v1" },
  );

  app.get("/health", async () => {
    await deps.pool.query("SELECT 1");
    return { status: "ok" };
  });

  const authenticate = async (req: FastifyRequest, reply: FastifyReply) => {
    const brandId = await keys.resolve(req.headers["x-api-key"] as string | undefined);
    if (!brandId) return reply.code(401).send({ error: "invalid_api_key" });
    req.brandId = brandId;
  };

  const ingest = async (req: FastifyRequest, reply: FastifyReply, items: unknown[]) => {
    if (items.length === 0) return reply.code(400).send({ error: "empty_batch" });
    if (items.length > MAX_BATCH) {
      return reply.code(413).send({ error: "batch_too_large", max: MAX_BATCH });
    }
    const { valid, rejected } = validateBatch(items, req.brandId);
    if (valid.length) await deps.publish(valid);
    const status = valid.length === 0 ? 400 : 202;
    return reply.code(status).send({ accepted: valid.length, rejected });
  };

  /** Canonical events: a single object or an array of up to MAX_BATCH. */
  app.post("/v1/events", { preHandler: authenticate }, async (req, reply) => {
    const body = req.body;
    return ingest(req, reply, Array.isArray(body) ? body : [body]);
  });

  /** Native payloads from a platform, converted by its adapter. */
  app.post<{ Params: { adapter: string } }>("/v1/ingest/:adapter", { preHandler: authenticate }, async (req, reply) => {
    const adapter = getAdapter(req.params.adapter);
    if (!adapter) return reply.code(404).send({ error: "unknown_adapter", available: listAdapters() });
    let items: unknown[];
    try {
      items = adapter.toCanonical(req.body);
    } catch (err) {
      return reply.code(400).send({ error: "adapter_failed", message: (err as Error).message });
    }
    return ingest(req, reply, items);
  });

  /**
   * Queue one or more messages. They still go through every compliance rule in the dispatcher;
   * this endpoint cannot bypass consent, responsible gaming, REPEP, the send window or the caps.
   */
  app.post("/v1/messages", { preHandler: authenticate }, async (req, reply) => {
    const items = Array.isArray(req.body) ? req.body : [req.body];
    if (items.length === 0 || items.length > MAX_BATCH) return reply.code(400).send({ error: "invalid_batch_size", max: MAX_BATCH });
    const valid: SendRequest[] = [];
    const rejected: { index: number; errors: { path: string; message: string }[] }[] = [];
    items.forEach((item, index) => {
      const r = sendRequestSchema.safeParse(item);
      if (!r.success) {
        rejected.push({ index, errors: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
      } else if (r.data.brand !== req.brandId) {
        rejected.push({ index, errors: [{ path: "brand", message: "API key does not belong to this brand" }] });
      } else {
        valid.push(r.data);
      }
    });
    if (valid.length) await deps.publishSend(valid);
    return reply.code(valid.length ? 202 : 400).send({ accepted: valid.length, rejected });
  });

  // One-click unsubscribe (RFC 8058). GET shows a confirmation page so link scanners never unsubscribe anyone.
  app.get<{ Params: { token: string } }>("/u/:token", async (req, reply) => {
    const claims = verifyUnsubscribe(req.params.token, deps.unsubscribeSecret);
    reply.type("text/html; charset=utf-8");
    if (!claims) return reply.code(404).send(page("Enlace no válido", "<p>Este enlace no es válido o ya expiró.</p>"));
    return reply.send(
      page(
        "Cancelar suscripción",
        `<p>¿Quieres dejar de recibir mensajes promocionales por ${CHANNEL_NAMES[claims.channel] ?? claims.channel}?</p>
         <form method="post"><button type="submit">Sí, cancelar suscripción</button></form>`,
      ),
    );
  });

  app.post<{ Params: { token: string } }>("/u/:token", async (req, reply) => {
    const claims = verifyUnsubscribe(req.params.token, deps.unsubscribeSecret);
    reply.type("text/html; charset=utf-8");
    if (!claims) return reply.code(404).send(page("Enlace no válido", "<p>Este enlace no es válido o ya expiró.</p>"));
    const now = new Date().toISOString();
    const event: CanonicalEvent = {
      transactionId: `unsubscribe:${claims.channel}:${now}`,
      brand: claims.brand,
      playerId: claims.playerId,
      type: "consent_changed",
      occurredAt: now,
      rollback: false,
      properties: { channel: claims.channel, granted: false, source: "unsubscribe_link" },
    };
    await deps.publish([event]);
    return reply.send(page("Listo", "<p>Ya no recibirás mensajes promocionales por este canal.</p>"));
  });

  return app;
}

const CHANNEL_NAMES: Record<string, string> = { email: "correo electrónico", sms: "SMS", push: "notificaciones" };

function page(title: string, body: string): string {
  return `<!doctype html><html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>body{font-family:system-ui,sans-serif;max-width:480px;margin:64px auto;padding:0 16px;line-height:1.5}
button{font:inherit;padding:10px 16px;border-radius:6px;border:1px solid #333;background:#111;color:#fff;cursor:pointer}</style></head>
<body><h1>${title}</h1>${body}</body></html>`;
}
