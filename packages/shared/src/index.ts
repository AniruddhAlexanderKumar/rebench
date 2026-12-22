/**
 * @rebench/shared — single source of truth for cross-app domain constants,
 * money/tax maths and permission vocabulary.
 *
 * Pricing * values * are intentionally NOT defined here: they are served by
 * the API (`GET /api/billing/plans`) so they can be changed server-side
 * without a frontend release. This package only carries the PlanId type.
 */

// ── Roles ────────────────────────────────────────────────────────────────────
export const ROLES = ["owner", "manager", "technician", "receptionist"] as const;
export type Role = (typeof ROLES)[number];

// ── Repair ticket statuses ───────────────────────────────────────────────────
export const TICKET_STATUSES = [
  "received",
  "awaiting_diagnosis",
  "diagnosing",
  "awaiting_customer_approval",
  "awaiting_parts",
  "repair_in_progress",
  "quality_check",
  "ready_for_collection",
  "completed",
  "cancelled",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  received: "Received",
  awaiting_diagnosis: "Awaiting Diagnosis",
  diagnosing: "Diagnosing",
  awaiting_customer_approval: "Awaiting Customer Approval",
  awaiting_parts: "Awaiting Parts",
  repair_in_progress: "Repair in Progress",
  quality_check: "Quality Check",
  ready_for_collection: "Ready for Collection",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** Allowed forward transitions. `completed` and `cancelled` are terminal. */
export const ALLOWED_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  received: ["awaiting_diagnosis", "diagnosing", "cancelled"],
  awaiting_diagnosis: ["diagnosing", "awaiting_customer_approval", "cancelled"],
  diagnosing: ["awaiting_customer_approval", "awaiting_parts", "repair_in_progress", "cancelled"],
  awaiting_customer_approval: ["repair_in_progress", "awaiting_parts", "diagnosing", "cancelled"],
  awaiting_parts: ["repair_in_progress", "diagnosing", "cancelled"],
  repair_in_progress: ["quality_check", "awaiting_parts", "cancelled"],
  quality_check: ["ready_for_collection", "repair_in_progress", "cancelled"],
  ready_for_collection: ["completed", "repair_in_progress"],
  completed: [],
  cancelled: [],
};

export const ACTIVE_TICKET_STATUSES: TicketStatus[] = TICKET_STATUSES.filter(
  (s) => s !== "completed" && s !== "cancelled",
);

// ── Priorities ───────────────────────────────────────────────────────────────
export const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

// ── Plans (values come from the API) ─────────────────────────────────────────
export const PLAN_IDS = ["free", "pro", "business"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface PlanInfo {
  id: PlanId;
  name: string;
  monthlyPriceCents: number;
  currency: string;
  /** Max repair tickets created per calendar month; null = unlimited. */
  ticketsPerMonth: number | null;
  /** Max active employees incl. owner; null = unlimited. */
  maxEmployees: number | null;
  /** Max inventory SKUs; null = unlimited. */
  maxInventoryItems: number | null;
  quotations: boolean;
  invoicing: boolean;
  customerTracking: boolean;
  analytics: "basic" | "advanced";
  multipleBranches: boolean;
  features: string[];
}

// ── Money helpers (all amounts are integer paise/cents) ─────────────────────
export interface MoneyLine {
  qty: number;
  unitPriceCents: number;
}

export interface Totals {
  subtotalCents: number;
  discountCents: number;
  taxableCents: number;
  taxCents: number;
  totalCents: number;
}

/**
 * Server-side totals for quotations/invoices. taxRateBps is basis points
 * (1800 = 18%). This is arithmetic only — Rebench does not claim GST filing
 * compliance; tax names/rates are configurable per organisation.
 */
export function computeTotals(
  lines: MoneyLine[],
  discountCents: number,
  taxRateBps: number,
): Totals {
  const subtotalCents = lines.reduce(
    (sum, l) => sum + Math.round(l.qty) * l.unitPriceCents,
    0,
  );
  const safeDiscount = Math.max(0, Math.min(discountCents || 0, subtotalCents));
  const taxableCents = subtotalCents - safeDiscount;
  const taxCents = Math.round((taxableCents * taxRateBps) / 10000);
  return {
    subtotalCents,
    discountCents: safeDiscount,
    taxableCents,
    taxCents,
    totalCents: taxableCents + taxCents,
  };
}

export function formatINR(cents: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/** Parse a rupee string like "1,299.50" to integer paise. Returns NaN if invalid. */
export function rupeesToCents(value: string): number {
  const cleaned = value.replace(/[^0-9.]/g, "");
  if (!cleaned) return NaN;
  const n = Number(cleaned);
  if (Number.isNaN(n)) return NaN;
  return Math.round(n * 100);
}

export function centsToRupeesInput(cents: number): string {
  return (cents / 100).toFixed(2).replace(/\.00$/, "");
}
