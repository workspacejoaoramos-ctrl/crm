import { readFile } from "node:fs/promises";
import { createPool, withTransaction } from "@crm/db";
import { contactHash, normalizeEmail, normalizePhone } from "@crm/messaging";

/**
 * Replaces a suppression list from a file with one contact per line.
 *   import-suppressions <file> --source repep --channel sms            (national list, all brands)
 *   import-suppressions <file> --source manual --channel email --brand marca-mx
 * The REPEP must be refreshed at least every 30 days; this run replaces the previous import.
 */
const args = process.argv.slice(2);
const file = args[0];
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const source = opt("source") ?? "repep";
const channel = opt("channel") ?? "sms";
const brand = opt("brand") ?? null;
if (!file || !["sms", "email"].includes(channel)) {
  console.error("Usage: import-suppressions <file> --source repep|manual --channel sms|email [--brand id]");
  process.exit(1);
}

const normalize = channel === "sms" ? normalizePhone : normalizeEmail;
const lines = (await readFile(file, "utf8")).split(/\r?\n/).map((l) => l.split(/[,;]/)[0]!.trim()).filter(Boolean);
const hashes = new Map<string, Buffer>();
let invalid = 0;
for (const line of lines) {
  const v = normalize(line);
  if (!v) invalid++;
  else hashes.set(v, contactHash(v));
}

const pool = createPool(process.env.DATABASE_URL ?? "postgres://crm:crm@localhost:5432/crm");
await withTransaction(pool, async (db) => {
  await db.query(`DELETE FROM suppressions WHERE source = $1 AND channel = $2 AND brand_id IS NOT DISTINCT FROM $3`, [source, channel, brand]);
  const all = [...hashes.values()];
  for (let i = 0; i < all.length; i += 5000) {
    await db.query(
      `INSERT INTO suppressions (brand_id, channel, value_hash, source)
       SELECT $1, $2, h, $3 FROM unnest($4::bytea[]) AS h ON CONFLICT DO NOTHING`,
      [brand, channel, source, all.slice(i, i + 5000)],
    );
  }
});
console.log(JSON.stringify({ imported: hashes.size, invalid, source, channel, brand }));
await pool.end();
