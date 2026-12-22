import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "../db/client.js";
import { registerBusiness, request, resetDb, tokenFromOutbox, uniqueEmail } from "./helpers.js";

describe("smoke", () => {
  beforeAll(async () => {
    await resetDb();
  });
  afterAll(async () => {
    await closeDb();
  });

  it("health check reports db up", async () => {
    const res = await request.get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.database).toBe("up");
  });

  it("registers a business, sets a session cookie and returns /me", async () => {
    const biz = await registerBusiness("smoke");
    const me = await biz.agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(biz.email);
    expect(me.body.organisation.plan).toBe("free");
    expect(me.body.user.emailVerified).toBe(false);
  });

  it("rejects short passwords and wrong credentials", async () => {
    const bad = await request.post("/api/auth/register").send({
      businessName: "Bad Co",
      ownerName: "Bad",
      email: uniqueEmail("bad"),
      password: "short",
    });
    expect(bad.status).toBe(422);

    const biz = await registerBusiness("loginfail");
    const wrong = await request.post("/api/auth/login").send({ email: biz.email, password: "wrong-password" });
    expect(wrong.status).toBe(401);
  });

  it("verifies email via the dev outbox token", async () => {
    const biz = await registerBusiness("verify");
    const token = tokenFromOutbox(biz.email, "/verify-email");
    const res = await request.post("/api/auth/verify-email").send({ token });
    expect(res.status).toBe(200);
    const me = await biz.agent.get("/api/auth/me");
    expect(me.body.user.emailVerified).toBe(true);
    // token is single-use
    const again = await request.post("/api/auth/verify-email").send({ token });
    expect(again.status).toBe(400);
  });
});
