import { getEnv, razorpayConfigured } from "../env.js";
import { billingNotConfigured } from "../lib/errors.js";
import { hmacSha256Hex, timingSafeEqualHex } from "../lib/tokens.js";

/**
 * Minimal Razorpay REST client (Subscriptions API) using fetch — secrets are
 * only ever used server-side. Test-mode keys are expected until the business
 * completes live merchant approval (see docs/BILLING.md).
 */

export interface RazorpaySubscription {
  id: string;
  status: string;
  plan_id?: string;
  current_start?: number;
  current_end?: number;
  customer_id?: string;
  notes?: Record<string, string>;
}

async function razorpayFetch(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const env = getEnv();
  if (!razorpayConfigured(env)) {
    throw billingNotConfigured(
      "Razorpay is not configured on the server (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET missing)",
    );
  }
  const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = (body.error as { description?: string } | undefined)?.description;
    throw new Error(`Razorpay API ${path} failed (${res.status}): ${err ?? "unknown error"}`);
  }
  return body;
}

export function razorpayPlanIdFor(plan: "pro" | "business"): string {
  const env = getEnv();
  const id = plan === "pro" ? env.RAZORPAY_PLAN_ID_PRO : env.RAZORPAY_PLAN_ID_BUSINESS;
  if (!id) {
    throw billingNotConfigured(
      `No Razorpay Plan ID configured for the ${plan} plan (set RAZORPAY_PLAN_ID_${plan.toUpperCase()})`,
    );
  }
  return id;
}

export async function createSubscription(params: {
  planId: string;
  organisationId: string;
  totalCount: number;
}): Promise<{ id: string; shortUrl?: string; status: string }> {
  const body = await razorpayFetch("/subscriptions", {
    method: "POST",
    body: JSON.stringify({
      plan_id: params.planId,
      total_count: params.totalCount,
      quantity: 1,
      customer_notify: 1,
      notes: { organisation_id: params.organisationId, source: "rebench" },
    }),
  });
  return {
    id: String(body.id),
    shortUrl: typeof body.short_url === "string" ? body.short_url : undefined,
    status: String(body.status ?? "created"),
  };
}

export async function fetchSubscription(id: string): Promise<RazorpaySubscription> {
  return (await razorpayFetch(`/subscriptions/${encodeURIComponent(id)}`)) as unknown as RazorpaySubscription;
}

export async function cancelSubscription(id: string): Promise<void> {
  await razorpayFetch(`/subscriptions/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    body: JSON.stringify({ cancel_at_cycle_end: 1 }),
  });
}

/** Verify a Razorpay webhook's X-Razorpay-Signature (HMAC-SHA256 of the raw body). */
export function verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
  const env = getEnv();
  if (!env.RAZORPAY_WEBHOOK_SECRET || !signature) return false;
  const expected = hmacSha256Hex(env.RAZORPAY_WEBHOOK_SECRET, rawBody);
  return timingSafeEqualHex(expected, signature);
}
