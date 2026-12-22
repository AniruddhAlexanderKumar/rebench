import type { PlanId, PlanInfo } from "@rebench/shared";
import type { organisations } from "../db/schema.js";

/**
 * Pricing is configured HERE, on the server. The frontend fetches
 * GET /api/billing/plans and must never hardcode privileges.
 * Change values/prices in this one file (or move them to environment/database
 * later) — every enforcement point reads effectivePlan().
 */
export const PLANS: Record<PlanId, PlanInfo> = {
  free: {
    id: "free",
    name: "Free",
    monthlyPriceCents: 0,
    currency: "INR",
    ticketsPerMonth: 20,
    maxEmployees: 1,
    maxInventoryItems: 100,
    quotations: true,
    invoicing: true,
    customerTracking: true,
    analytics: "basic",
    multipleBranches: false,
    features: [
      "20 repair tickets / month",
      "1 employee",
      "Basic inventory (100 items)",
      "Quotations & invoicing",
      "Customer repair tracking",
      "Basic analytics",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    monthlyPriceCents: 39900,
    currency: "INR",
    ticketsPerMonth: null,
    maxEmployees: 3,
    maxInventoryItems: null,
    quotations: true,
    invoicing: true,
    customerTracking: true,
    analytics: "advanced",
    multipleBranches: false,
    features: [
      "Unlimited repair tickets",
      "3 employees",
      "Full inventory & suppliers",
      "Advanced analytics & profitability",
      "Everything in Free",
    ],
  },
  business: {
    id: "business",
    name: "Business",
    monthlyPriceCents: 99900,
    currency: "INR",
    ticketsPerMonth: null,
    maxEmployees: 10,
    maxInventoryItems: null,
    quotations: true,
    invoicing: true,
    customerTracking: true,
    analytics: "advanced",
    multipleBranches: true,
    features: [
      "Unlimited repair tickets",
      "10 employees",
      "Multiple branches",
      "Advanced analytics & profitability",
      "Everything in Pro",
    ],
  },
};

type OrgRow = typeof organisations.$inferSelect;

/**
 * The plan actually in force right now. A paid plan whose period has ended
 * (or a cancelled/past-due subscription past its period) falls back to Free.
 * This is the single enforcement source used by all routes.
 */
export function effectivePlan(org: Pick<OrgRow, "plan" | "planStatus" | "currentPeriodEnd">): PlanInfo {
  if (org.plan === "free") return PLANS.free;
  const now = new Date();
  if (org.currentPeriodEnd && org.currentPeriodEnd.getTime() < now.getTime()) {
    return PLANS.free;
  }
  if (org.planStatus === "cancelled" && org.currentPeriodEnd && org.currentPeriodEnd.getTime() < now.getTime()) {
    return PLANS.free;
  }
  return PLANS[org.plan];
}

export function planById(id: PlanId): PlanInfo {
  return PLANS[id];
}
