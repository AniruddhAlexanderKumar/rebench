import pg from "pg";
import { runMigrations } from "../db/migrate.js";
import { closeDb } from "../db/client.js";

/**
 * Ensure the test database exists and has migrations applied.
 * TEST_DATABASE_URL (or DATABASE_URL) selects it; the database owner must be
 * able to CREATE DATABASE (true for the docker-compose postgres user).
 */
export default async function globalSetup(): Promise<void> {
  const url =
    process.env.TEST_DATABASE_URL ??
    process.env.DATABASE_URL ??
    "postgresql://rebench@127.0.0.1:5433/rebench_test";
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace("/", "");
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
  if (!exists.rows[0]) {
    // Database names come from developer configuration, not user input.
    await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, "")}"`);
  }
  await admin.end();

  await runMigrations(url);
  await closeDb();
}
