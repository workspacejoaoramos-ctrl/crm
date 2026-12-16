import { readdir, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClickHouseClient } from "@clickhouse/client";
import type pg from "pg";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function sqlFiles(dir: string): Promise<string[]> {
  return (await readdir(join(root, dir))).filter((f) => f.endsWith(".sql")).sort();
}

/** Applies pending Postgres migrations in order, each in its own transaction. */
export async function migratePostgres(pool: pg.Pool): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    // Serialize concurrent migrators (several containers starting at once).
    await client.query("SELECT pg_advisory_lock(7710001)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const done = new Set((await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    for (const file of await sqlFiles("migrations")) {
      if (done.has(file)) continue;
      const sql = await readFile(join(root, "migrations", file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(7710001)").catch(() => {});
    client.release();
  }
  return applied;
}

/** ClickHouse DDL files must be idempotent (CREATE ... IF NOT EXISTS). */
export async function migrateClickHouse(ch: ClickHouseClient): Promise<void> {
  for (const file of await sqlFiles("clickhouse")) {
    await ch.command({ query: await readFile(join(root, "clickhouse", file), "utf8") });
  }
}
