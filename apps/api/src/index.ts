import "dotenv/config";
import { createApp } from "./app.js";
import { closeDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { getEnv } from "./env.js";
import { ensureIntelligenceAdmin, purgeExpiredIntelligenceAudit } from "./lib/intelligence.js";

async function main(): Promise<void> {
  const env = getEnv();
  if (env.RUN_MIGRATIONS) {
    console.log("[rebench] running database migrations…");
    await runMigrations();
    console.log("[rebench] migrations applied");
  }
  const app = createApp();
  const server = app.listen(env.PORT, env.HOST, () => {
    console.log(`[rebench] API listening on http://${env.HOST}:${env.PORT}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[rebench] ${signal} received, shutting down…`);
    server.close(async () => {
      await closeDb().catch(() => undefined);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("[rebench] fatal startup error", err);
  process.exit(1);
});
