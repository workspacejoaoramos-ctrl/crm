import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "@crm/db";

export function hashKey(key: string): Buffer {
  return createHash("sha256").update(key).digest();
}

export function generateKey(): string {
  return `crm_${randomBytes(24).toString("base64url")}`;
}

/** Resolves an ingestion API key to its brand. Short in-memory cache keeps Postgres off the hot path. */
export class ApiKeyResolver {
  private cache = new Map<string, { brandId: string | null; expires: number }>();

  constructor(
    private readonly pool: Pool,
    private readonly ttlMs = 60_000,
  ) {}

  async resolve(key: string | undefined): Promise<string | null> {
    if (!key) return null;
    const cacheKey = hashKey(key).toString("hex");
    const hit = this.cache.get(cacheKey);
    if (hit && hit.expires > Date.now()) return hit.brandId;
    const { rows } = await this.pool.query<{ brand_id: string }>(
      "SELECT brand_id FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL",
      [hashKey(key)],
    );
    const brandId = rows[0]?.brand_id ?? null;
    this.cache.set(cacheKey, { brandId, expires: Date.now() + this.ttlMs });
    return brandId;
  }
}
