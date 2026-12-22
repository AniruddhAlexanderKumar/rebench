import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { getEnv } from "../env.js";
import * as schema from "./schema.js";

export type Db = NodePgDatabase<typeof schema>;

let pool: pg.Pool | null = null;
let db: Db | null = null;

/**
 * Neon (and other cloud Postgres) requires SSL. Neon connection strings
 * normally already carry `sslmode=require`; enforce it defensively for
 * *.neon.tech hosts when the parameter is missing, without touching local
 * development URLs. The existing `pg` driver handles the rest.
 */
export function normalizeConnectionString(url: string): string {
  try {
    const parsed = new URL(url);
    const isNeonHost = /(^|\.)neon\.tech$/i.test(parsed.hostname) || parsed.hostname.includes("-pooler.");
    if (isNeonHost && !parsed.searchParams.has("sslmode")) {
      parsed.searchParams.set("sslmode", "require");
      return parsed.toString();
    }
    return url;
  } catch {
    return url;
  }
}

export function getPool(databaseUrl?: string): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: normalizeConnectionString(databaseUrl ?? getEnv().DATABASE_URL),
      max: 10,
    });
  }
  return pool;
}

export function getDb(databaseUrl?: string): Db {
  if (!db) {
    db = drizzle(getPool(databaseUrl), { schema });
  }
  return db;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    db = null;
  }
}
