import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { getAdapter, listAdapters } from "@crm/core";
import type { Pool } from "@crm/db";
import { ApiKeyResolver } from "./auth.js";
import { MAX_BATCH, validateBatch, type Publisher } from "./ingest.js";

export interface AppDeps {
  pool: Pool;
  publish: Publisher;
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

  return app;
}
