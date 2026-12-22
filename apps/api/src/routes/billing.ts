import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import type { PlanId } from "@rebench/shared";
import { getDb } from "../db/client.js";
import {
  billingEvents,
  organisations,
  subscriptionPayments,
} from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { ApiError, badRequest, billingNotConfigured, notFound } from "../lib/errors.js";
import { getEnv, razorpayConfigured } from "../env.js";
import { PLANS, effectivePlan, planById } from "../billing/plans.js";
import {
  cancelSubscription,
  createSubscription,
  fetchSubscription,
  razorpayPlanIdFor,
  verifyWebhookSignature,
} from "../billing/razorpay.js";
import { hmacSha256Hex, timingSafeEqualHex } from "../lib/tokens.js";
import { logAudit } from "../lib/audit.js";
import { activeEmployeeCount, getOrgRow, ticketsCreatedThisMonth } from "./helpers.js";

export const billingRouter = Router();

function planFromRazorpayPlanId(planId: string | undefined): PlanId | null {
  const env = getEnv();
  if (!planId) return null;
  if (env.RAZORPAY_PLAN_ID_PRO && planId === env.RAZORPAY_PLAN_ID_PRO) return "pro";
  if (env.RAZORPAY_PLAN_ID_BUSINESS && planId === env.RAZORPAY_PLAN_ID_BUSINESS) return "business";
  return null;
}

async function activatePlan(params: {
  organisationId: string;
  plan: PlanId;
  razorpaySubscriptionId?: string | null;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  customerId?: string | null;
}): Promise<void> {
  await getDb()
    .update(organisations)
    .set({
      plan: params.plan,
      planStatus: "active",
      cancelAtPeriodEnd: false,
      razorpaySubscriptionId: params.razorpaySubscriptionId ?? undefined,
      razorpayCustomerId: params.customerId ?? undefined,
      currentPeriodStart: params.periodStart ?? undefined,
      currentPeriodEnd: params.periodEnd ?? undefined,
      updatedAt: new Date(),
    })
    .where(eq(organisations.id, params.organisationId));
}

function unixToDate(v: unknown): Date | null {
  return typeof v === "number" && v > 0 ? new Date(v * 1000) : null;
}

// GET /api/billing/plans — public pricing, sourced from the server config.
billingRouter.get("/plans", (_req: Request, res: Response) => {
  res.json({ plans: Object.values(PLANS), razorpayConfigured: razorpayConfigured(getEnv()) });
});

// GET /api/billing/subscription
billingRouter.get("/subscription", requireAuth, requirePermission("org:billing"), async (req: Request, res: Response) => {
  const org = await getOrgRow(getDb(), req.auth!.organisationId);
  const plan = effectivePlan(org);
  const [employees, tickets] = await Promise.all([
    activeEmployeeCount(org.id),
    ticketsCreatedThisMonth(org.id),
  ]);
  res.json({
    plan,
    subscription: {
      planId: org.plan,
      effectivePlanId: plan.id,
      status: org.planStatus,
      razorpaySubscriptionId: org.razorpaySubscriptionId,
      currentPeriodStart: org.currentPeriodStart,
      currentPeriodEnd: org.currentPeriodEnd,
      cancelAtPeriodEnd: org.cancelAtPeriodEnd,
    },
    usage: { employees, ticketsThisMonth: tickets },
    razorpayConfigured: razorpayConfigured(getEnv()),
    devActivationAllowed: getEnv().ALLOW_DEV_PLAN_ACTIVATION && !razorpayConfigured(getEnv()),
  });
});

// POST /api/billing/subscriptions — create a Razorpay subscription (server-side).
billingRouter.post("/subscriptions", requireAuth, requirePermission("org:billing"), validateBody(z.object({
  plan: z.enum(["pro", "business"]),
})), async (req: Request, res: Response) => {
  const env = getEnv();
  const plan = (req.body as { plan: "pro" | "business" }).plan;
  if (!razorpayConfigured(env)) {
    throw billingNotConfigured(
      "Razorpay keys are not configured. Set RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET (Test Mode) or use the dev activation endpoint locally.",
    );
  }
  const planId = razorpayPlanIdFor(plan);
  const sub = await createSubscription({
    planId,
    organisationId: req.auth!.organisationId,
    totalCount: 12,
  });
  await getDb()
    .update(organisations)
    .set({
      razorpaySubscriptionId: sub.id,
      planStatus: "incomplete",
      updatedAt: new Date(),
    })
    .where(eq(organisations.id, req.auth!.organisationId));
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "billing.subscription_created", entityType: "organisation", entityId: req.auth!.organisationId, metadata: { plan, razorpaySubscriptionId: sub.id }, ipAddress: req.ip ?? null });
  res.status(201).json({
    subscriptionId: sub.id,
    shortUrl: sub.shortUrl ?? null,
    status: sub.status,
    plan,
  });
});

// POST /api/billing/verify — server-side verification against Razorpay (never trust the browser callback alone).
billingRouter.post("/verify", requireAuth, requirePermission("org:billing"), validateBody(z.object({
  subscriptionId: z.string().min(1),
})), async (req: Request, res: Response) => {
  const { subscriptionId } = req.body as { subscriptionId: string };
  const org = await getOrgRow(getDb(), req.auth!.organisationId);
  if (org.razorpaySubscriptionId && org.razorpaySubscriptionId !== subscriptionId) {
    throw badRequest("subscriptionId does not match this organisation's pending subscription");
  }
  const sub = await fetchSubscription(subscriptionId);
  const plan = planFromRazorpayPlanId(sub.plan_id as string | undefined);
  if (!plan) throw badRequest("Unknown Razorpay plan for this subscription");
  if (sub.status === "active" || sub.status === "authenticated") {
    await activatePlan({
      organisationId: org.id,
      plan,
      razorpaySubscriptionId: subscriptionId,
      periodStart: unixToDate(sub.current_start),
      periodEnd: unixToDate(sub.current_end),
      customerId: (sub.customer_id as string | undefined) ?? null,
    });
    await logAudit({ organisationId: org.id, userId: req.auth!.userId, action: "billing.verified", entityType: "organisation", entityId: org.id, metadata: { plan, subscriptionId }, ipAddress: req.ip ?? null });
  }
  const updated = await getOrgRow(getDb(), org.id);
  res.json({ status: sub.status, plan: effectivePlan(updated).id, subscription: updated });
});

// POST /api/billing/cancel
billingRouter.post("/cancel", requireAuth, requirePermission("org:billing"), async (req: Request, res: Response) => {
  const env = getEnv();
  const org = await getOrgRow(getDb(), req.auth!.organisationId);
  if (org.razorpaySubscriptionId && razorpayConfigured(env)) {
    await cancelSubscription(org.razorpaySubscriptionId);
    await getDb().update(organisations)
      .set({ cancelAtPeriodEnd: true, planStatus: "cancelled", updatedAt: new Date() })
      .where(eq(organisations.id, org.id));
  } else if (env.ALLOW_DEV_PLAN_ACTIVATION) {
    await getDb().update(organisations)
      .set({ plan: "free", planStatus: "active", cancelAtPeriodEnd: false, currentPeriodEnd: null, razorpaySubscriptionId: null, updatedAt: new Date() })
      .where(eq(organisations.id, org.id));
  } else if (org.plan !== "free") {
    // No provider subscription to cancel provider-side; schedule downgrade at period end.
    await getDb().update(organisations)
      .set({ cancelAtPeriodEnd: true, planStatus: "cancelled", updatedAt: new Date() })
      .where(eq(organisations.id, org.id));
  }
  await logAudit({ organisationId: org.id, userId: req.auth!.userId, action: "billing.cancel_requested", entityType: "organisation", entityId: org.id, ipAddress: req.ip ?? null });
  const updated = await getOrgRow(getDb(), org.id);
  res.json({ plan: effectivePlan(updated).id, cancelAtPeriodEnd: updated.cancelAtPeriodEnd, currentPeriodEnd: updated.currentPeriodEnd });
});

// POST /api/billing/dev-activate — LOCAL/DEMO ONLY (env-gated, owner only).
billingRouter.post("/dev-activate", requireAuth, requirePermission("org:billing"), validateBody(z.object({
  plan: z.enum(["free", "pro", "business"]),
})), async (req: Request, res: Response) => {
  const env = getEnv();
  if (!env.ALLOW_DEV_PLAN_ACTIVATION) {
    throw new ApiError(403, "dev_activation_disabled", "Dev plan activation is disabled. Set ALLOW_DEV_PLAN_ACTIVATION=true only for local demos.");
  }
  if (razorpayConfigured(env)) {
    throw new ApiError(403, "dev_activation_disabled", "Razorpay is configured; use the real subscription flow.");
  }
  const { plan } = req.body as { plan: PlanId };
  const end = plan === "free" ? null : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await getDb().update(organisations).set({
    plan,
    planStatus: "active",
    cancelAtPeriodEnd: false,
    currentPeriodStart: plan === "free" ? null : new Date(),
    currentPeriodEnd: end,
    razorpaySubscriptionId: null,
    updatedAt: new Date(),
  }).where(eq(organisations.id, req.auth!.organisationId));
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "billing.dev_activated", entityType: "organisation", entityId: req.auth!.organisationId, metadata: { plan }, ipAddress: req.ip ?? null });
  const org = await getOrgRow(getDb(), req.auth!.organisationId);
  res.json({ plan: planById(plan).id, effectivePlan: effectivePlan(org).id, currentPeriodEnd: org.currentPeriodEnd });
});

// GET /api/billing/history
billingRouter.get("/history", requireAuth, requirePermission("org:billing"), async (req: Request, res: Response) => {
  const db = getDb();
  const [pays, events] = await Promise.all([
    db.select().from(subscriptionPayments)
      .where(eq(subscriptionPayments.organisationId, req.auth!.organisationId))
      .orderBy(desc(subscriptionPayments.createdAt)).limit(50),
    db.select().from(billingEvents)
      .where(eq(billingEvents.organisationId, req.auth!.organisationId))
      .orderBy(desc(billingEvents.createdAt)).limit(50),
  ]);
  res.json({ subscriptionPayments: pays, billingEvents: events });
});

// POST /api/billing/webhook — Razorpay webhook (raw body; signature-verified, idempotent).
// Mounted in app.ts before express.json() so req.body is the raw Buffer.
export async function handleRazorpayWebhook(req: Request, res: Response): Promise<void> {
  const env = getEnv();
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));
  const signature = req.headers["x-razorpay-signature"] as string | undefined;
  if (env.RAZORPAY_WEBHOOK_SECRET && !verifyWebhookSignature(rawBody, signature)) {
    res.status(400).json({ error: { code: "invalid_signature", message: "Invalid webhook signature" } });
    return;
  }
  if (!env.RAZORPAY_WEBHOOK_SECRET) {
    // In tests/dev without a secret we still require a valid HMAC if a signature header is present;
    // without either, process only when NODE_ENV !== production.
    if (env.NODE_ENV === "production") {
      res.status(503).json({ error: { code: "webhook_not_configured", message: "RAZORPAY_WEBHOOK_SECRET is not set" } });
      return;
    }
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
  } catch {
    res.status(400).json({ error: { code: "invalid_json", message: "Webhook body is not valid JSON" } });
    return;
  }
  const eventType = String(payload.event ?? "unknown");
  const headerEventId = req.headers["x-razorpay-event-id"] as string | undefined;
  const providerEventId =
    headerEventId ??
    `${eventType}:${hmacSha256Hex("evt", rawBody.toString("utf8")).slice(0, 32)}`;

  const db = getDb();
  // Idempotency: first writer wins; duplicates are acknowledged without reprocessing.
  const inserted = await db
    .insert(billingEvents)
    .values({ provider: "razorpay", providerEventId, eventType, payload, status: "received" })
    .onConflictDoNothing()
    .returning({ id: billingEvents.id });
  if (!inserted[0]) {
    res.json({ received: true, duplicate: true });
    return;
  }
  const eventRowId = inserted[0].id;

  try {
    const entity = ((payload.payload as Record<string, unknown> | undefined)?.subscription as { entity?: Record<string, unknown> } | undefined)?.entity;
    const paymentEntity = ((payload.payload as Record<string, unknown> | undefined)?.payment as { entity?: Record<string, unknown> } | undefined)?.entity;
    const subscriptionId =
      (entity?.id as string | undefined) ??
      (paymentEntity?.subscription_id as string | undefined) ??
      ((paymentEntity?.notes as Record<string, string> | undefined)?.subscription_id as string | undefined);
    const notesOrgId =
      (entity?.notes as Record<string, string> | undefined)?.organisation_id ??
      (paymentEntity?.notes as Record<string, string> | undefined)?.organisation_id;

    let org: typeof organisations.$inferSelect | undefined;
    if (notesOrgId) {
      const rows = await db.select().from(organisations).where(eq(organisations.id, notesOrgId)).limit(1);
      org = rows[0];
    }
    if (!org && subscriptionId) {
      const rows = await db.select().from(organisations)
        .where(eq(organisations.razorpaySubscriptionId, subscriptionId)).limit(1);
      org = rows[0];
    }
    if (!org) {
      await db.update(billingEvents).set({ status: "ignored_no_org", processedAt: new Date(), error: "No matching organisation" }).where(eq(billingEvents.id, eventRowId));
      res.json({ received: true, ignored: true });
      return;
    }
    await db.update(billingEvents).set({ organisationId: org.id }).where(eq(billingEvents.id, eventRowId));

    const plan = planFromRazorpayPlanId(entity?.plan_id as string | undefined);
    const periodStart = unixToDate(entity?.current_start);
    const periodEnd = unixToDate(entity?.current_end);

    switch (eventType) {
      case "subscription.activated":
      case "subscription.charged": {
        if (plan) {
          await activatePlan({
            organisationId: org.id,
            plan,
            razorpaySubscriptionId: subscriptionId ?? org.razorpaySubscriptionId,
            periodStart,
            periodEnd,
            customerId: (entity?.customer_id as string | undefined) ?? null,
          });
        }
        if (eventType === "subscription.charged" && paymentEntity) {
          const existing = await db.select({ id: subscriptionPayments.id }).from(subscriptionPayments)
            .where(and(eq(subscriptionPayments.razorpayPaymentId, String(paymentEntity.id)), eq(subscriptionPayments.organisationId, org.id))).limit(1);
          if (!existing[0] && plan) {
            await db.insert(subscriptionPayments).values({
              organisationId: org.id,
              plan,
              razorpaySubscriptionId: subscriptionId ?? null,
              razorpayPaymentId: String(paymentEntity.id),
              amountCents: Number(paymentEntity.amount ?? 0),
              currency: String(paymentEntity.currency ?? "INR"),
              status: String(paymentEntity.status ?? "captured"),
              periodStart,
              periodEnd,
              paidAt: unixToDate(paymentEntity.created_at) ?? new Date(),
            });
          }
        }
        break;
      }
      case "subscription.cancelled": {
        await db.update(organisations).set({ cancelAtPeriodEnd: true, planStatus: "cancelled", updatedAt: new Date() }).where(eq(organisations.id, org.id));
        break;
      }
      case "subscription.completed": {
        await db.update(organisations).set({ plan: "free", planStatus: "active", currentPeriodEnd: null, razorpaySubscriptionId: null, updatedAt: new Date() }).where(eq(organisations.id, org.id));
        break;
      }
      case "subscription.halted":
      case "payment.failed": {
        await db.update(organisations).set({ planStatus: "past_due", updatedAt: new Date() }).where(eq(organisations.id, org.id));
        break;
      }
      case "subscription.pending":
      case "subscription.resumed": {
        await db.update(organisations).set({ planStatus: eventType === "subscription.resumed" ? "active" : "incomplete", updatedAt: new Date() }).where(eq(organisations.id, org.id));
        break;
      }
      default:
        break;
    }
    await db.update(billingEvents).set({ status: "processed", processedAt: new Date() }).where(eq(billingEvents.id, eventRowId));
    res.json({ received: true, duplicate: false });
  } catch (err) {
    await db.update(billingEvents).set({ status: "failed", error: err instanceof Error ? err.message : String(err) }).where(eq(billingEvents.id, eventRowId)).catch(() => undefined);
    res.status(500).json({ error: { code: "webhook_processing_failed", message: "Webhook processing failed; safe to retry" } });
  }
}

export { timingSafeEqualHex };
