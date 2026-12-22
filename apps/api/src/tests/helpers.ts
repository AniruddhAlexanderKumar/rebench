import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import supertest from "supertest";
import { createApp } from "../app.js";
import { getDb } from "../db/client.js";

export const app = createApp();
export const request = supertest(app);

let counter = 0;
export function uniqueEmail(prefix = "user"): string {
  counter += 1;
  return `${prefix}-${Date.now()}-${counter}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

export interface RegisteredBusiness {
  agent: ReturnType<typeof supertest.agent>;
  user: { id: string; email: string; name: string; role: string; organisationId: string };
  organisationId: string;
  email: string;
  password: string;
}

export async function registerBusiness(prefix = "shop"): Promise<RegisteredBusiness> {
  const agent = supertest.agent(app);
  const email = uniqueEmail(prefix);
  const password = "password123";
  const res = await agent.post("/api/auth/register").send({
    businessName: `${prefix} repairs`,
    ownerName: "Owner One",
    email,
    password,
  });
  if (res.status !== 201) {
    throw new Error(`register failed ${res.status}: ${JSON.stringify(res.body)}`);
  }
  return {
    agent,
    user: res.body.user,
    organisationId: res.body.organisation.id,
    email,
    password,
  };
}

export async function loginAgent(email: string, password: string) {
  const agent = supertest.agent(app);
  const res = await agent.post("/api/auth/login").send({ email, password });
  if (res.status !== 200) throw new Error(`login failed ${res.status}: ${JSON.stringify(res.body)}`);
  return agent;
}

export async function resetDb(): Promise<void> {
  const db = getDb();
  const rows = (await db.execute(
    sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
  )) as unknown as { rows: Array<{ tablename: string }> };
  const tables = rows.rows.map((r) => `"${r.tablename.replace(/"/g, "")}"`);
  if (tables.length) {
    await db.execute(sql.raw(`TRUNCATE TABLE ${tables.join(", ")} RESTART IDENTITY CASCADE`));
  }
  const outbox = process.env.OUTBOX_DIR ?? "/tmp/rebench-test-outbox";
  try {
    fs.rmSync(path.resolve(outbox), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** Read the dev-outbox email for a recipient and extract a token from its link. */
export function tokenFromOutbox(recipient: string, linkFragment: string): string {
  const outbox = path.resolve(process.env.OUTBOX_DIR ?? "/tmp/rebench-test-outbox");
  const file = path.join(outbox, "emails.jsonl");
  const lines = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const mail = JSON.parse(lines[i]) as { to: string; text: string };
    if (mail.to === recipient && mail.text.includes(linkFragment)) {
      const match = mail.text.match(/token=([A-Za-z0-9_-]+)/);
      if (match) return match[1];
    }
  }
  throw new Error(`No outbox email with ${linkFragment} for ${recipient}`);
}
