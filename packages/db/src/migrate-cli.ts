import { createPool } from "./postgres.js";
import { createClickHouse } from "./clickhouse.js";
import { migrateClickHouse, migratePostgres } from "./migrate.js";

const pool = createPool(requireEnv("DATABASE_URL"));
const applied = await migratePostgres(pool);
console.log(applied.length ? `Postgres: applied ${applied.join(", ")}` : "Postgres: up to date");
await pool.end();

if (process.env.CLICKHOUSE_URL) {
  const ch = createClickHouse(process.env.CLICKHOUSE_URL);
  await migrateClickHouse(ch);
  console.log("ClickHouse: up to date");
  await ch.close();
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
}
