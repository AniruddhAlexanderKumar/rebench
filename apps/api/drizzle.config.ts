import { defineConfig } from "drizzle-kit";

// Migrations are committed under the repo-root database/migrations directory.
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "../../database/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://rebench:rebench@localhost:5432/rebench",
  },
  verbose: true,
  strict: true,
});
