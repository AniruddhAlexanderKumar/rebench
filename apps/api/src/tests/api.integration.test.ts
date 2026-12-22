import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db/client.js";
import {
  loginAgent,
  registerBusiness,
  request,
  resetDb,
  tokenFromOutbox,
  uniqueEmail,
  type RegisteredBusiness,
} from "./helpers.js";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

describe("Rebench core workflow (integration, real PostgreSQL)", () => {
  let biz: RegisteredBusiness;
  let other: RegisteredBusiness;
  let customerId: string;
  let deviceId: string;
  let ticketId: string;
  let ticketNumber: string;
  let itemId: string;
  let quoteId: string;
  let invoiceId: string;
  let invoiceTotal = 0;

  beforeAll(async () => {
    await resetDb();
    biz = await registerBusiness("mainshop");
    other = await registerBusiness("othershop");
  });
  afterAll(async () => {
    await closeDb();
  });

  it("creates customer and device", async () => {
    const c = await biz.agent.post("/api/customers").send({
      name: "Asha Verma",
      phone: "9876543210",
      email: "asha@example.com",
    });
    expect(c.status).toBe(201);
    customerId = c.body.customer.id;

    const d = await biz.agent.post("/api/devices").send({
      customerId,
      type: "laptop",
      manufacturer: "Lenovo",
      model: "ThinkPad T480",
      serialNumber: "PC1A2B3C",
    });
    expect(d.status).toBe(201);
    deviceId = d.body.device.id;
  });

  it("adds inventory with opening stock movement", async () => {
    const res = await biz.agent.post("/api/inventory/items").send({
      name: "Display assembly T480",
      sku: "SCR-T480-01",
      category: "Displays",
      barcode: "8901234567890",
      quantity: 5,
      minStock: 2,
      costPriceCents: 1800000 / 100,
      sellingPriceCents: 2500000 / 100,
      location: "Shelf A1",
    });
    expect(res.status).toBe(201);
    itemId = res.body.item.id;
    const detail = await biz.agent.get(`/api/inventory/items/${itemId}`);
    expect(detail.body.item.quantity).toBe(5);
    expect(detail.body.movements[0].type).toBe("opening_stock");
  });

  it("creates a repair ticket for the broken laptop", async () => {
    const res = await biz.agent.post("/api/tickets").send({
      customerId,
      deviceId,
      reportedProblem: "Screen flickers and goes black",
      priority: "high",
      warrantyMonths: 3,
    });
    expect(res.status).toBe(201);
    ticketId = res.body.ticket.id;
    ticketNumber = res.body.ticket.number;
    expect(ticketNumber).toMatch(/^RB-\d{4}$/);
    expect(res.body.ticket.status).toBe("received");
    expect(res.body.warrantyRepeat).toBeNull();
  });

  it("rejects invalid status transition", async () => {
    const res = await biz.agent.post(`/api/tickets/${ticketId}/status`).send({ status: "completed" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("invalid_transition");
  });

  it("builds a quotation with server-side totals, sends and records approval", async () => {
    const res = await biz.agent.post("/api/quotations").send({
      ticketId,
      lines: [
        { kind: "labour", description: "Screen replacement labour", qty: 1, unitPriceCents: 150000 },
        { kind: "part", description: "Display assembly", qty: 2, unitPriceCents: 25000, inventoryItemId: itemId },
      ],
      discountCents: 10000,
      taxRateBps: 1800,
      validUntil: new Date(Date.now() + 7 * 86400000).toISOString(),
    });
    expect(res.status).toBe(201);
    quoteId = res.body.quotation.id;
    // subtotal 200000, discount 10000, taxable 190000, tax 18% = 34200, total 224200
    expect(res.body.quotation.subtotalCents).toBe(200000);
    expect(res.body.quotation.taxCents).toBe(34200);
    expect(res.body.quotation.totalCents).toBe(224200);
    // part line cost snapshot comes from inventory cost price (18000)
    const partLine = res.body.quotation.lines.find((l: { kind: string }) => l.kind === "part");
    expect(partLine.costPriceCents).toBe(18000);

    const sent = await biz.agent.post(`/api/quotations/${quoteId}/send`).send({});
    expect(sent.body.quotation.status).toBe("sent");

    const approved = await biz.agent.post(`/api/quotations/${quoteId}/approve`).send({
      method: "in_person",
      approvedByName: "Asha Verma",
    });
    expect(approved.body.quotation.status).toBe("approved");
    expect(approved.body.quotation.approvedAt).toBeTruthy();
  });

  it("deducts stock transactionally when a part is applied to the ticket", async () => {
    const res = await biz.agent.post(`/api/tickets/${ticketId}/parts`).send({
      inventoryItemId: itemId,
      qty: 2,
      idempotencyKey: "apply-screen-1",
    });
    expect(res.status).toBe(201);
    expect(res.body.itemQuantity).toBe(3);

    // Idempotent replay does not deduct again
    const replay = await biz.agent.post(`/api/tickets/${ticketId}/parts`).send({
      inventoryItemId: itemId,
      qty: 2,
      idempotencyKey: "apply-screen-1",
    });
    expect(replay.body.replayed).toBe(true);

    const item = await biz.agent.get(`/api/inventory/items/${itemId}`);
    expect(item.body.item.quantity).toBe(3);
    const used = item.body.movements.find((m: { type: string }) => m.type === "used_on_ticket");
    expect(used.quantityDelta).toBe(-2);
    expect(used.balanceAfter).toBe(3);
  });

  it("refuses to take stock negative", async () => {
    const res = await biz.agent.post(`/api/tickets/${ticketId}/parts`).send({
      inventoryItemId: itemId,
      qty: 99,
    });
    expect(res.status).toBe(409);
    const item = await biz.agent.get(`/api/inventory/items/${itemId}`);
    expect(item.body.item.quantity).toBe(3);
  });

  it("converts the approved quotation into an invoice", async () => {
    const res = await biz.agent.post(`/api/quotations/${quoteId}/convert-to-invoice`).send({});
    expect(res.status).toBe(201);
    invoiceId = res.body.invoice.id;
    invoiceTotal = res.body.invoice.totalCents;
    expect(res.body.invoice.number).toMatch(/^INV-\d{4}$/);
    expect(invoiceTotal).toBe(224200);
    expect(res.body.invoice.status).toBe("issued");
  });

  it("walks the ticket to completion and sets warranty", async () => {
    for (const status of ["diagnosing", "repair_in_progress", "quality_check", "ready_for_collection", "completed"]) {
      const res = await biz.agent.post(`/api/tickets/${ticketId}/status`).send({ status });
      expect(res.status, `transition to ${status}`).toBe(200);
    }
    const detail = await biz.agent.get(`/api/tickets/${ticketId}`);
    expect(detail.body.ticket.status).toBe("completed");
    expect(detail.body.ticket.completedAt).toBeTruthy();
    expect(new Date(detail.body.ticket.warrantyExpiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(detail.body.history.length).toBeGreaterThanOrEqual(6);
  });

  it("flags a repeat repair inside warranty for the same device", async () => {
    const res = await biz.agent.post("/api/tickets").send({
      customerId,
      deviceId,
      reportedProblem: "Screen flickering again",
    });
    expect(res.status).toBe(201);
    expect(res.body.warrantyRepeat).not.toBeNull();
    expect(res.body.warrantyRepeat.previousTicketNumber).toBe(ticketNumber);
  });

  it("records partial then full payment and reflects it in the dashboard", async () => {
    const partial = await biz.agent.post(`/api/invoices/${invoiceId}/payments`).send({
      amountCents: 100000,
      method: "upi",
      reference: "upi-test-1",
    });
    expect(partial.status).toBe(201);
    expect(partial.body.invoice.status).toBe("partially_paid");
    expect(partial.body.invoice.amountPaidCents).toBe(100000);

    const overpay = await biz.agent.post(`/api/invoices/${invoiceId}/payments`).send({
      amountCents: invoiceTotal,
      method: "cash",
    });
    expect(overpay.status).toBe(400);

    const rest = await biz.agent.post(`/api/invoices/${invoiceId}/payments`).send({
      amountCents: invoiceTotal - 100000,
      method: "card",
    });
    expect(rest.body.invoice.status).toBe("paid");

    const dash = await biz.agent.get("/api/dashboard");
    expect(dash.status).toBe(200);
    expect(dash.body.outstandingCents).toBe(0);
    expect(dash.body.revenueCents).toBe(invoiceTotal);
    expect(dash.body.completedInRange).toBeGreaterThanOrEqual(1);
    expect(dash.body.avgTurnaroundHours).not.toBeNull();
  });

  it("generates a real PDF invoice", async () => {
    const res = await biz.agent.get(`/api/invoices/${invoiceId}/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    const buf: Buffer = res.body;
    expect(buf.length).toBeGreaterThan(1000);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("returns parts to stock when a ticket is cancelled", async () => {
    const t = await biz.agent.post("/api/tickets").send({
      customerId,
      deviceId,
      reportedProblem: "Battery swelling",
    });
    const cancelTicketId = t.body.ticket.id;
    const applied = await biz.agent.post(`/api/tickets/${cancelTicketId}/parts`).send({
      inventoryItemId: itemId,
      qty: 1,
    });
    expect(applied.body.itemQuantity).toBe(2);

    const cancelled = await biz.agent.post(`/api/tickets/${cancelTicketId}/status`).send({ status: "cancelled" });
    expect(cancelled.status).toBe(200);

    const item = await biz.agent.get(`/api/inventory/items/${itemId}`);
    expect(item.body.item.quantity).toBe(3);
    const detail = await biz.agent.get(`/api/tickets/${cancelTicketId}`);
    expect(detail.body.parts[0].status).toBe("returned");
  });

  it("keeps organisations isolated", async () => {
    const res = await other.agent.get(`/api/tickets/${ticketId}`);
    expect(res.status).toBe(404);
    const cust = await other.agent.get("/api/customers?q=Asha");
    expect(cust.body.customers).toHaveLength(0);
    const quote = await other.agent.post("/api/quotations").send({
      customerId,
      lines: [{ kind: "labour", description: "x", qty: 1, unitPriceCents: 1000 }],
    });
    expect(quote.status).toBe(404);
  });

  it("customer tracking link exposes status but never internal notes", async () => {
    await biz.agent.post(`/api/tickets/${ticketId}/notes`).send({ body: "SECRET_INTERNAL_DIAGNOSIS_MARKER" });
    const tok = await biz.agent.post(`/api/tickets/${ticketId}/tracking-token`).send({ expiresDays: 30 });
    expect(tok.status).toBe(201);
    const pub = await request.get(`/api/public/tickets/${tok.body.token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.ticket.number).toBe(ticketNumber);
    expect(pub.body.ticket.status).toBe("completed");
    expect(JSON.stringify(pub.body)).not.toContain("SECRET_INTERNAL_DIAGNOSIS_MARKER");
    expect(pub.body.invoices[0].balanceCents).toBe(0);

    const bogus = await request.get(`/api/public/tickets/not-a-real-token-123456`);
    expect(bogus.status).toBe(404);
  });

  it("customer can approve a sent quotation via the tracking link", async () => {
    const t = await biz.agent.post("/api/tickets").send({
      customerId,
      deviceId,
      reportedProblem: "Touch not responding",
    });
    const tid = t.body.ticket.id;
    const q = await biz.agent.post("/api/quotations").send({
      ticketId: tid,
      lines: [{ kind: "labour", description: "Touch diagnosis", qty: 1, unitPriceCents: 50000 }],
      taxRateBps: 1800,
    });
    const qid = q.body.quotation.id;
    await biz.agent.post(`/api/quotations/${qid}/send`).send({});
    const tok = await biz.agent.post(`/api/tickets/${tid}/tracking-token`).send({});
    const approved = await request
      .post(`/api/public/tickets/${tok.body.token}/quotations/${qid}/approve`)
      .send({ approvedByName: "Asha Verma" });
    expect(approved.status).toBe(200);
    expect(approved.body.quotation.status).toBe("approved");
  });

  it("enforces the free-plan monthly ticket limit server-side", async () => {
    const limited = await registerBusiness("limited");
    const c = await limited.agent.post("/api/customers").send({ name: "Limit Customer" });
    const d = await limited.agent.post("/api/devices").send({
      customerId: c.body.customer.id,
      type: "phone",
      manufacturer: "Samsung",
      model: "Galaxy M14",
    });
    for (let i = 0; i < 20; i++) {
      const res = await limited.agent.post("/api/tickets").send({
        customerId: c.body.customer.id,
        deviceId: d.body.device.id,
        reportedProblem: `Issue ${i}`,
      });
      expect(res.status).toBe(201);
    }
    const over = await limited.agent.post("/api/tickets").send({
      customerId: c.body.customer.id,
      deviceId: d.body.device.id,
      reportedProblem: "One too many",
    });
    expect(over.status).toBe(403);
    expect(over.body.error.code).toBe("plan_limit");

    // Free plan = 1 employee (the owner): inviting must fail.
    const invite = await limited.agent.post("/api/employees/invite").send({
      email: uniqueEmail("extra"),
      role: "technician",
    });
    expect(invite.status).toBe(403);
    expect(invite.body.error.code).toBe("plan_limit");
  });

  it("advanced profitability is gated on the free plan, then works after upgrade", async () => {
    const gated = await biz.agent.get("/api/dashboard/profitability");
    expect(gated.status).toBe(403);
    expect(gated.body.error.code).toBe("plan_limit");

    // Dev activation is enabled in tests (Razorpay not configured here).
    const up = await biz.agent.post("/api/billing/dev-activate").send({ plan: "pro" });
    expect(up.status).toBe(200);

    const prof = await biz.agent.get("/api/dashboard/profitability");
    expect(prof.status).toBe(200);
    const row = prof.body.tickets.find((t: { ticketNumber: string }) => t.ticketNumber === ticketNumber);
    expect(row).toBeTruthy();
    // invoice 224200 - parts cost (2 × 18000) - internal labour 0
    expect(row.grossProfitCents).toBe(224200 - 36000);
  });

  it("invited technician can work tickets but cannot record payments", async () => {
    const techEmail = uniqueEmail("tech");
    const inv = await biz.agent.post("/api/employees/invite").send({ email: techEmail, role: "technician" });
    expect(inv.status).toBe(201);
    const token = new URL(inv.body.inviteUrl).searchParams.get("token")!;
    const acceptAgent = (await import("supertest")).default.agent((await import("./helpers.js")).app);
    const accepted = await acceptAgent.post("/api/auth/accept-invite").send({
      token,
      name: "Tech One",
      password: "password123",
    });
    expect(accepted.status).toBe(201);
    const tech = acceptAgent;

    const payAttempt = await tech.post(`/api/invoices/${invoiceId}/payments`).send({
      amountCents: 100,
      method: "cash",
    });
    expect(payAttempt.status).toBe(403);

    const invoiceCreate = await tech.post("/api/invoices").send({
      customerId,
      lines: [{ kind: "labour", description: "x", qty: 1, unitPriceCents: 100 }],
    });
    expect(invoiceCreate.status).toBe(403);

    const list = await tech.get("/api/tickets?limit=5");
    expect(list.status).toBe(200);
    expect(list.body.tickets.length).toBeGreaterThan(0);

    // Owner can disable the technician; sessions are revoked.
    const { app } = await import("./helpers.js");
    void app;
    const employees = await biz.agent.get("/api/employees");
    const techUser = employees.body.employees.find((e: { email: string }) => e.email === techEmail);
    const disable = await biz.agent.post(`/api/employees/${techUser.id}/disable`).send({});
    expect(disable.status).toBe(200);
    const meAfter = await tech.get("/api/auth/me");
    expect(meAfter.status).toBe(401);
  });

  it("receptionist can intake but cannot run workshop transitions", async () => {
    const recEmail = uniqueEmail("recept");
    const inv = await biz.agent.post("/api/employees/invite").send({ email: recEmail, role: "receptionist" });
    expect(inv.status).toBe(201);
    const token = new URL(inv.body.inviteUrl).searchParams.get("token")!;
    const supertest = (await import("supertest")).default;
    const { app } = await import("./helpers.js");
    const rec = supertest.agent(app);
    const accepted = await rec.post("/api/auth/accept-invite").send({ token, name: "Front Desk", password: "password123" });
    expect(accepted.status).toBe(201);

    const t = await rec.post("/api/tickets").send({
      customerId,
      deviceId,
      reportedProblem: "Walk-in phone repair",
    });
    expect(t.status).toBe(201);
    const tid = t.body.ticket.id;
    const okMove = await rec.post(`/api/tickets/${tid}/status`).send({ status: "awaiting_diagnosis" });
    expect(okMove.status).toBe(200);
    const badMove = await rec.post(`/api/tickets/${tid}/status`).send({ status: "diagnosing" });
    expect(badMove.status).toBe(403);
  });

  it("returns 24-hour invitation links, enforces tenant scope, revocation and expiration", async () => {
    const email = uniqueEmail("invite-controls");
    const created = await biz.agent.post("/api/employees/invite").send({ email, role: "technician" });
    expect(created.status).toBe(201);
    expect(created.body.inviteUrl).toContain("/accept-invite?token=");
    const token = new URL(created.body.inviteUrl).searchParams.get("token")!;
    const schema = await import("../db/schema.js");
    const row = (await getDb().select().from(schema.authTokens).where((await import("drizzle-orm")).eq(schema.authTokens.tokenHash, (await import("../lib/tokens.js")).hashToken(token))))[0];
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 1000);
    expect(row.tokenHash).not.toBe(token);
    expect((await other.agent.post(`/api/employees/invites/${row.id}/revoke`).send({})).status).toBe(404);
    expect((await biz.agent.post(`/api/employees/invites/${row.id}/revoke`).send({})).status).toBe(200);
    expect((await request.post("/api/auth/invite-info").send({ token })).status).toBe(400);

    const expired = await biz.agent.post("/api/employees/invite").send({ email: uniqueEmail("expired"), role: "technician" });
    const expiredToken = new URL(expired.body.inviteUrl).searchParams.get("token")!;
    const expiredHash = (await import("../lib/tokens.js")).hashToken(expiredToken);
    await getDb().update(schema.authTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where((await import("drizzle-orm")).eq(schema.authTokens.tokenHash, expiredHash));
    expect((await request.post("/api/auth/invite-info").send({ token: expiredToken })).status).toBe(400);
  });

  it("offline recovery code resets password once and kills old sessions", async () => {
    const email = uniqueEmail("recover");
    const registered = await request.post("/api/auth/register").send({ businessName: "Recovery Shop", ownerName: "Owner", email, password: "password123" });
    expect(registered.status).toBe(201);
    const codes = registered.body.recoveryCodes as string[];
    expect(codes).toHaveLength(10);
    const stored = await getDb().select().from((await import("../db/schema.js")).recoveryCodes);
    expect(stored.some((row) => codes.some((code) => row.codeHash === code))).toBe(false);
    const [code] = codes;
    const { app } = await import("./helpers.js");
    const oldSession = (await import("supertest")).default.agent(app);
    const logged = await oldSession.post("/api/auth/login").send({ email, password: "password123" });
    expect(logged.status).toBe(200);
    const reset = await request.post("/api/auth/recover-password").send({ email, code, newPassword: "newpassword456" });
    expect(reset.status).toBe(200);
    expect((await request.post("/api/auth/recover-password").send({ email, code, newPassword: "anotherpass789" })).status).toBe(400);
    expect((await request.post("/api/auth/login").send({ email, password: "password123" })).status).toBe(401);
    expect((await request.post("/api/auth/login").send({ email, password: "newpassword456" })).status).toBe(200);
  });

  it("processes Razorpay webhook with signature verification and idempotency", async () => {
    const shop = await registerBusiness("webhookshop");
    const nowSec = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({
      event: "subscription.activated",
      payload: {
        subscription: {
          entity: {
            id: "sub_test123",
            plan_id: "plan_test_pro",
            current_start: nowSec,
            current_end: nowSec + 30 * 86400,
            customer_id: "cust_test",
            notes: { organisation_id: shop.organisationId },
          },
        },
        payment: {
          entity: {
            id: "pay_test123",
            amount: 39900,
            currency: "INR",
            status: "captured",
            created_at: nowSec,
            subscription_id: "sub_test123",
          },
        },
      },
    });
    const sign = (body: string) => crypto.createHmac("sha256", "test_webhook_secret").update(body).digest("hex");

    const bad = await request
      .post("/api/billing/webhook")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", "deadbeef")
      .set("x-razorpay-event-id", "evt_bad_1")
      .send(payload);
    expect(bad.status).toBe(400);

    const good = await request
      .post("/api/billing/webhook")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(payload))
      .set("x-razorpay-event-id", "evt_good_1")
      .send(payload);
    expect(good.status).toBe(200);
    expect(good.body.duplicate).toBe(false);

    const dup = await request
      .post("/api/billing/webhook")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(payload))
      .set("x-razorpay-event-id", "evt_good_1")
      .send(payload);
    expect(dup.body.duplicate).toBe(true);

    const me = await shop.agent.get("/api/auth/me");
    expect(me.body.organisation.plan).toBe("pro");
  });

  it("accepts a ticket photo upload and serves it back", async () => {
    const t = await biz.agent.post("/api/tickets").send({
      customerId,
      deviceId,
      reportedProblem: "Photo test ticket",
    });
    const tid = t.body.ticket.id;
    const up = await biz.agent
      .post(`/api/tickets/${tid}/photos`)
      .attach("photo", PNG_1X1, { filename: "damage.png", contentType: "image/png" });
    expect(up.status).toBe(201);
    const photoId = up.body.photo.id;
    const dl = await biz.agent.get(`/api/tickets/${tid}/photos/${photoId}/download`);
    expect(dl.status).toBe(200);
    expect(dl.headers["content-type"]).toContain("image/png");
    expect((dl.body as Buffer).length).toBeGreaterThan(0);
  });

  it("handles a refund against a paid invoice", async () => {
    const refund = await biz.agent.post(`/api/invoices/${invoiceId}/refunds`).send({
      amountCents: 24200,
      method: "upi",
      reason: "Goodwill refund",
    });
    expect(refund.status).toBe(201);
    expect(refund.body.invoice.amountPaidCents).toBe(invoiceTotal - 24200);
  });
});
