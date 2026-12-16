import { createPool, migratePostgres, type Pool } from "@crm/db";

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://crm:crm@localhost:5432/crm_test";

export async function freshDatabase(): Promise<Pool> {
  const pool = createPool(TEST_DATABASE_URL);
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migratePostgres(pool);
  await pool.query(
    "INSERT INTO brands (id, name, default_timezone, segob_permit) VALUES ('marca-mx', 'Marca MX', 'America/Mexico_City', 'DGJS/TEST/2026')",
  );
  return pool;
}
