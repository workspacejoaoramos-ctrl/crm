import { createPool } from "@crm/db";
import { generateKey, hashKey } from "./auth.js";

// Usage: create-key <brand-id> [brand name] [label]
const [brandId, brandName = brandId, label = "default"] = process.argv.slice(2);
if (!brandId) {
  console.error("Usage: create-key <brand-id> [brand name] [label]");
  process.exit(1);
}
const pool = createPool(process.env.DATABASE_URL ?? "postgres://crm:crm@localhost:5432/crm");
await pool.query("INSERT INTO brands (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING", [brandId, brandName]);
const key = generateKey();
await pool.query("INSERT INTO api_keys (brand_id, key_hash, label) VALUES ($1, $2, $3)", [brandId, hashKey(key), label]);
console.log(key);
await pool.end();
