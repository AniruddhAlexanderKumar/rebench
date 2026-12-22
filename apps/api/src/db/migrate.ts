import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDb, normalizeConnectionString } from "./client.js";
import * as schema from "./schema.js";
import { getEnv } from "../env.js";

/** Resolve database/migrations relative to apps/api (works from src via tsx and dist). */
export function migrationsFolder(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // src/db -> src -> apps/api -> apps -> repo root (same depth for dist/db)
  return path.resolve(here, "../../../../database/migrations");
}

/**
 * Apply migrations over a dedicated, short-lived connection.
 * Prefers the direct (unpooled) Neon URL when DATABASE_URL_UNPOOLED is set —
 * DDL/migrations should not go through PgBouncer pooling — and falls back to
 * DATABASE_URL (local Docker Postgres, tests). An explicit argument wins.
 */
export async function runMigrations(databaseUrl?: string): Promise<void> {
  // Only consult the environment when no explicit URL was given (tests pass one
  // directly and their global-setup process may not have DATABASE_URL set).
  let url = databaseUrl;
  if (!url) {
    const env = getEnv();
    url = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
  }
  const pool = new pg.Pool({ connectionString: normalizeConnectionString(url), max: 1 });
  try {
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: migrationsFolder() });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runMigrations()
    .then(async () => {
      console.log("[rebench] migrations applied");
      await closeDb();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error("[rebench] migration failed", err);
      await closeDb().catch(() => undefined);
      process.exit(1);
    });
}
