import { afterAll, beforeAll, describe, expect, it } from "vitest";
import supertest from "supertest";
import { app, registerBusiness, resetDb, uniqueEmail } from "./helpers.js";
import { closeDb } from "../db/client.js";
import { getDb } from "../db/client.js";
import { intelligenceAdmins } from "../db/schema.js";
import { hashToken } from "../lib/tokens.js";
import { eq } from "drizzle-orm";

/**
 * Rebench Intelligence admin tests. The admin is provisioned from the
 * INTELLIGENCE_INITIAL_PASSWORD test env var (see vitest.config.ts) and must
 * change password before any dashboard data is served. Password-only
 * authentication (no 2FA); recovery uses emailed single-use reset links.
 * Tests in this file run sequentially against shared admin state.
 */
const ADMIN_EMAIL = "kaniruddh14962@gmail.com";
const INITIAL_PASSWORD = "intelligence-test-initial-123";
const NEW_PASSWORD = "intelligence-test-new-password-123";

type Agent = ReturnType<typeof supertest.agent>;
let readyAgent: Agent;
let adminPassword = NEW_PASSWORD;
const RESET_PASSWORD = "intelligence-test-reset-password-456";

function rangeQuery(): string {
  const to = new Date();
  const from = new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  return `from=${from.toISOString()}&to=${to.toISOString()}`;
}

beforeAll(async () => {
  await resetDb();
});

afterAll(async () => {
  await closeDb();
});

describe("rebench intelligence", () => {
  it("rejects unauthenticated access and wrong credentials", async () => {
    const agent = supertest.agent(app);
    expect((await agent.get("/api/intelligence/me")).status).toBe(401);
    expect((await agent.get(`/api/intelligence/dashboard?${rangeQuery()}`)).status).toBe(401);

    const wrongEmail = await agent.post("/api/intelligence/login").send({ email: "nobody@example.com", password: "whatever123" });
    expect(wrongEmail.status).toBe(401);

    const wrongPassword = await agent.post("/api/intelligence/login").send({ email: ADMIN_EMAIL, password: "not-the-password" });
    expect(wrongPassword.status).toBe(401);
  });

  it("provisions from env and forces password change before data access", async () => {
    const agent = supertest.agent(app);
    const login = await agent.post("/api/intelligence/login").send({ email: ADMIN_EMAIL, password: INITIAL_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.admin.mustChangePassword).toBe(true);
    expect(login.body.admin.mfaEnabled).toBeUndefined();
    expect(login.body.ready).toBeUndefined();

    const blocked1 = await agent.get(`/api/intelligence/dashboard?${rangeQuery()}`);
    expect(blocked1.status).toBe(403);
    expect(blocked1.body.error.code).toBe("intelligence_password_change_required");


    const badChange = await agent
      .post("/api/intelligence/change-password")
      .send({ currentPassword: "wrong", newPassword: NEW_PASSWORD });
    expect(badChange.status).toBe(401);

    const changed = await agent
      .post("/api/intelligence/change-password")
      .send({ currentPassword: INITIAL_PASSWORD, newPassword: NEW_PASSWORD });
    expect(changed.status).toBe(200);
    expect(changed.body.admin.mustChangePassword).toBe(false);

    // Password-only: dashboard unlocks immediately after the forced change,
    // and the old MFA endpoints no longer exist.
    expect(changed.body.admin.ready).toBe(true);
    expect((await agent.post("/api/intelligence/mfa/setup").send({})).status).toBe(404);
    expect((await agent.post("/api/intelligence/mfa/verify").send({ preAuthToken: "x".repeat(20), code: "123456" })).status).toBe(404);
    expect((await agent.post("/api/intelligence/mfa/verify-setup").send({ code: "123456" })).status).toBe(404);

    readyAgent = agent;
    const dash = await agent.get(`/api/intelligence/dashboard?${rangeQuery()}`);
    expect(dash.status).toBe(200);
    expect(typeof dash.body.platform.totalUsers).toBe("number");
    expect(typeof dash.body.commercial.mrrCents).toBe("number");
    expect(dash.body.privacy.suppressionThreshold).toBe(5);
    // No opted-in organisations in this fresh DB → industry stays an honest empty state.
    expect(dash.body.industry.status).toBe("insufficient_opted_in_organisations");
    expect(dash.body.product.feedback.collected).toBe(false);
  });

  it("logs in with password only on subsequent logins", async () => {
    const agent = supertest.agent(app);
    const login = await agent.post("/api/intelligence/login").send({ email: ADMIN_EMAIL, password: NEW_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.requiresMfa).toBeUndefined();
    expect(login.body.admin.ready).toBe(true);
    expect((await agent.get(`/api/intelligence/dashboard?${rangeQuery()}`)).status).toBe(200);
    readyAgent = agent;
  });

  it("keeps tenant users and intelligence sessions fully separate", async () => {
    const business = await registerBusiness("tenant-check");

    // Tenant cookie → Intelligence API: rejected.
    expect((await business.agent.get("/api/intelligence/me")).status).toBe(401);
    expect((await business.agent.get(`/api/intelligence/dashboard?${rangeQuery()}`)).status).toBe(401);
    expect((await business.agent.get(`/api/intelligence/export?${rangeQuery()}&format=csv`)).status).toBe(401);

    // Intelligence cookie → tenant API: rejected.
    expect((await readyAgent.get("/api/auth/me")).status).toBe(401);
    expect((await readyAgent.get("/api/tickets")).status).toBe(401);
  });

  it("stores analytics consent at registration and withdraws it immediately", async () => {
    const agent = supertest.agent(app);
    const email = uniqueEmail("optin-shop");
    const reg = await agent.post("/api/auth/register").send({
      businessName: "Opt In Repairs",
      ownerName: "Opt In Owner",
      email,
      password: "password123",
      analyticsOptIn: true,
    });
    expect(reg.status).toBe(201);

    const settings1 = await agent.get("/api/organisation/settings");
    expect(settings1.body.organisation.analyticsOptIn).toBe(true);

    const withdraw = await agent.post("/api/organisation/analytics/withdraw").send({});
    expect(withdraw.status).toBe(200);
    expect(withdraw.body.analyticsOptIn).toBe(false);

    const settings2 = await agent.get("/api/organisation/settings");
    expect(settings2.body.organisation.analyticsOptIn).toBe(false);
  });

  it("exports aggregated CSV/XLSX with no identifiers", async () => {
    const csv = await readyAgent.get(`/api/intelligence/export?${rangeQuery()}&format=csv&report=industry`);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    const text = String(csv.text ?? "");
    expect(text).toContain("Insufficient opted-in organisations");
    // No personal or business identifiers may appear in exports.
    expect(text).not.toContain("@example.com");
    expect(text).not.toContain("Opt In Repairs");
    expect(text).not.toContain("kaniruddh14962");

    const xlsx = await readyAgent.get(`/api/intelligence/export?${rangeQuery()}&format=xlsx&report=full`);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers["content-type"]).toContain("spreadsheetml");
  });

  it("supports secure password recovery via reset link", async () => {
    const agent = supertest.agent(app);
    // Generic response whether or not the account exists.
    const forgotAdmin = await agent.post("/api/intelligence/forgot-password").send({ email: ADMIN_EMAIL });
    expect(forgotAdmin.status).toBe(200);
    expect(forgotAdmin.body.ok).toBe(true);
    const forgotGhost = await agent.post("/api/intelligence/forgot-password").send({ email: "ghost@example.com" });
    expect(forgotGhost.status).toBe(200);
    expect(forgotGhost.body.ok).toBe(true);

    const badReset = await agent.post("/api/intelligence/reset-password").send({ token: "bogus-token-value-123456", newPassword: RESET_PASSWORD });
    expect(badReset.status).toBe(400);

    // Seed a known single-use token hash (the emailed link carries the plaintext).
    const token = "test-reset-token-0123456789abcdef";
    await getDb()
      .update(intelligenceAdmins)
      .set({ passwordResetTokenHash: hashToken(token), passwordResetExpiresAt: new Date(Date.now() + 60 * 60 * 1000) })
      .where(eq(intelligenceAdmins.email, ADMIN_EMAIL));

    const reset = await agent.post("/api/intelligence/reset-password").send({ token, newPassword: RESET_PASSWORD });
    expect(reset.status).toBe(200);

    // Token is single-use.
    const reuse = await agent.post("/api/intelligence/reset-password").send({ token, newPassword: RESET_PASSWORD });
    expect(reuse.status).toBe(400);

    // Old password rejected, new password works; existing sessions revoked.
    expect((await agent.post("/api/intelligence/login").send({ email: ADMIN_EMAIL, password: NEW_PASSWORD })).status).toBe(401);
    adminPassword = RESET_PASSWORD;
    const freshAgent = supertest.agent(app);
    const relogin = await freshAgent.post("/api/intelligence/login").send({ email: ADMIN_EMAIL, password: RESET_PASSWORD });
    expect(relogin.status).toBe(200);
    expect((await readyAgent.get(`/api/intelligence/dashboard?${rangeQuery()}`)).status).toBe(401);
    readyAgent = freshAgent;
  });

  it("locks the admin account after repeated failed logins", async () => {
    const agent = supertest.agent(app);
    for (let i = 0; i < 5; i++) {
      const res = await agent.post("/api/intelligence/login").send({ email: ADMIN_EMAIL, password: "wrong-password" });
      expect(res.status).toBe(401);
    }
    const locked = await agent.post("/api/intelligence/login").send({ email: ADMIN_EMAIL, password: adminPassword });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe("intelligence_locked");
  });
});
