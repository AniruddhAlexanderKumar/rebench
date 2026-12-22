import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getDb, closeDb } from "./client.js";

/** Resolve database/migrations relative to apps/api (works from src via tsx and dist). */
export function migrationsFolder(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // src/db -> src -> apps/api -> apps -> repo root (same depth for dist/db)
  return path.resolve(here, "../../../../database/migrations");
}

export async function runMigrations(databaseUrl?: string): Promise<void> {
  const folder = migrationsFolder();
  await migrate(getDb(databaseUrl), { migrationsFolder: folder });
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
