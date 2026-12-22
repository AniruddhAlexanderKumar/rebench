import { and, gte, inArray, isNotNull, isNull, lte, sql, type SQL } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  auditLogs,
  billingEvents,
  devices,
  intelligenceSessions,
  invoices,
  inventoryItems,
  notifications,
  organisations,
  repairTickets,
  sessions,
  subscriptionPayments,
  ticketParts,
  users,
} from "../db/schema.js";
import { effectivePlan, PLANS } from "../billing/plans.js";
import { metricsSnapshot } from "../lib/metrics.js";

/**
 * Rebench Intelligence aggregates.
 *
 * Privacy contract:
 * - Platform/commercial sections contain only platform-level totals (no
 *   per-organisation rows, no personal data).
 * - Industry benchmarking includes ONLY organisations that explicitly opted
 *   in (organisations.analyticsOptIn).
 * - Category breakdowns are suppressed when fewer than
 *   SUPPRESSION_THRESHOLD distinct organisations contribute, so exports (and
 *   the dashboard) cannot identify individual businesses.
 * - No customer names, contacts, serial numbers, invoice numbers or other
 *   record-level identifiers are ever selected here.
 */
export const SUPPRESSION_THRESHOLD = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CategoryRow {
  label: string;
  count: number | null;
  organisations: number | null;
  suppressed: boolean;
}

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

async function scalar(query: SQL): Promise<number> {
  const res = (await getDb().execute(query)) as unknown as { rows: Array<{ c: number | string }> };
  return num(res.rows[0]?.c);
}

function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fillDays(from: Date, to: Date, map: Map<string, number>): Array<{ day: string; count: number }> {
  const out: Array<{ day: string; count: number }> = [];
  const cur = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));
  while (cur.getTime() <= end.getTime()) {
    const key = dayKey(cur);
    out.push({ day: key, count: map.get(key) ?? 0 });
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

interface Agg {
  count: number;
  orgs: Set<string>;
}

function aggregateRows(
  rows: Array<{ label: string; organisationId: string; weight?: number }>,
): CategoryRow[] {
  const map = new Map<string, Agg>();
  for (const r of rows) {
    const agg = map.get(r.label) ?? { count: 0, orgs: new Set<string>() };
    agg.count += r.weight ?? 1;
    agg.orgs.add(r.organisationId);
    map.set(r.label, agg);
  }
  return [...map.entries()]
    .map(([label, agg]) => {
      const suppressed = agg.orgs.size < SUPPRESSION_THRESHOLD;
      return {
        label,
        count: suppressed ? null : agg.count,
        organisations: suppressed ? null : agg.orgs.size,
        suppressed,
      } satisfies CategoryRow;
    })
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
}

/** Keyword classification of the customer-reported problem (derived, label-only). */
export function classifyFault(problem: string): string {
  const t = problem.toLowerCase();
  if (/(water|liquid|spill|dropped in|monsoon)/.test(t)) return "Water / liquid damage";
  if (/(screen|display|lcd|oled|flicker|black screen|touch not|dead pixel)/.test(t)) return "Display / screen";
  if (/battery|drains|swollen|not charging|charging/.test(t)) return "Battery / charging";
  if (/(no power|not turning on|won'?t turn on|dead|switch)/.test(t)) return "Power / no-boot";
  if (/(software|update|boot loop|virus|hang|lag|freeze|reset)/.test(t)) return "Software / OS";
  if (/(motherboard|logic board|chip|ic |short circuit)/.test(t)) return "Motherboard / board-level";
  if (/camera/.test(t)) return "Camera";
  if (/(speaker|audio|sound|mic|microphone)/.test(t)) return "Audio";
  if (/(keyboard|trackpad|touchpad|key)/.test(t)) return "Keyboard / input";
  if (/(hinge|body|bez aerobic|casing|frame)/.test(t)) return "Hinge / body";
  if (/(port|usb|jack|connector)/.test(t)) return "Ports / connectors";
  return "Other / unclassified";
}

const FEATURE_LABELS: Record<string, string> = {
  ticket: "Repairs",
  inventory: "Inventory",
  invoice: "Invoices",
  payment: "Payments",
  quote: "Quotations",
  customer: "Customers",
  employee: "Employees",
  billing: "Billing",
  organisation: "Organisation settings",
  auth: "Authentication",
};

export async function computeIntelligenceStats(from: Date, to: Date) {
  const db = getDb();
  const durationMs = to.getTime() - from.getTime();
  const prevFrom = new Date(from.getTime() - durationMs);
  const prevTo = new Date(from.getTime() - 1);

  const orgRows = await db
    .select()
    .from(organisations)
    .where(isNull(organisations.deletedAt));
  const optedInOrgs = orgRows.filter((o) => o.analyticsOptIn);
  const optedInIds = optedInOrgs.map((o) => o.id);

  // ── Platform growth ────────────────────────────────────────────────────────
  const [totalUsers, dau, wau, mau, newUsers, newOrganisations, activeOrganisations] = await Promise.all([
    scalar(sql`SELECT count(*)::int AS c FROM users`),
    scalar(sql`SELECT count(DISTINCT user_id)::int AS c FROM sessions WHERE created_at >= ${new Date(to.getTime() - DAY_MS)} AND created_at <= ${to}`),
    scalar(sql`SELECT count(DISTINCT user_id)::int AS c FROM sessions WHERE created_at >= ${new Date(to.getTime() - 7 * DAY_MS)} AND created_at <= ${to}`),
    scalar(sql`SELECT count(DISTINCT user_id)::int AS c FROM sessions WHERE created_at >= ${new Date(to.getTime() - 30 * DAY_MS)} AND created_at <= ${to}`),
    scalar(sql`SELECT count(*)::int AS c FROM users WHERE created_at >= ${from} AND created_at <= ${to}`),
    scalar(sql`SELECT count(*)::int AS c FROM organisations WHERE deleted_at IS NULL AND created_at >= ${from} AND created_at <= ${to}`),
    scalar(sql`SELECT count(DISTINCT organisation_id)::int AS c FROM repair_tickets WHERE deleted_at IS NULL AND created_at >= ${from} AND created_at <= ${to}`),
  ]);

  // Retention: share of the cohort created in the 30 days before the range
  // that signed in (session created) during the range.
  const cohortStart = new Date(from.getTime() - 30 * DAY_MS);
  const cohortRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(gte(users.createdAt, cohortStart), lte(users.createdAt, from)));
  const retainedRows = cohortRows.length
    ? await db
        .selectDistinct({ userId: sessions.userId })
        .from(sessions)
        .where(and(inArray(sessions.userId, cohortRows.map((r) => r.id)), gte(sessions.createdAt, from), lte(sessions.createdAt, to)))
    : [];
  const retentionRate = cohortRows.length ? retainedRows.length / cohortRows.length : null;

  const regDayRows = (await db.execute(sql`
    SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS c
    FROM users WHERE created_at >= ${from} AND created_at <= ${to} GROUP BY 1`)) as unknown as {
    rows: Array<{ day: string; c: number }>;
  };
  const registrationsByDay = fillDays(from, to, new Map(regDayRows.rows.map((r) => [r.day, num(r.c)])));

  const ticketDayRows = (await db.execute(sql`
    SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS c
    FROM repair_tickets WHERE deleted_at IS NULL AND created_at >= ${from} AND created_at <= ${to} GROUP BY 1`)) as unknown as {
    rows: Array<{ day: string; c: number }>;
  };
  const ticketsByDay = fillDays(from, to, new Map(ticketDayRows.rows.map((r) => [r.day, num(r.c)])));

  // ── Commercial ─────────────────────────────────────────────────────────────
  const withPlan = orgRows.map((o) => ({ org: o, plan: effectivePlan(o) }));
  const paying = withPlan.filter((w) => w.plan.id !== "free");
  const mrrCents = paying.reduce((sum, w) => sum + w.plan.monthlyPriceCents, 0);
  const distribution = (["free", "pro", "business"] as const).map((id) => ({
    plan: id,
    organisations: withPlan.filter((w) => w.plan.id === id).length,
  }));
  const payingAtStart = orgRows.filter(
    (o) =>
      o.plan !== "free" &&
      o.currentPeriodEnd &&
      o.currentPeriodEnd.getTime() >= from.getTime() &&
      (!o.currentPeriodStart || o.currentPeriodStart.getTime() <= from.getTime()),
  ).length;
  const churned = orgRows.filter(
    (o) =>
      o.plan !== "free" &&
      o.currentPeriodEnd &&
      o.currentPeriodEnd.getTime() >= from.getTime() &&
      o.currentPeriodEnd.getTime() <= to.getTime() &&
      (o.cancelAtPeriodEnd || o.planStatus === "cancelled"),
  ).length;

  const [paymentFailures, subscriptionRevenueCents] = await Promise.all([
    scalar(sql`SELECT count(*)::int AS c FROM billing_events
      WHERE created_at >= ${from} AND created_at <= ${to}
      AND (event_type ILIKE '%fail%' OR event_type ILIKE '%halt%' OR status = 'failed')`),
    scalar(sql`SELECT COALESCE(SUM(amount_cents),0)::int AS c FROM subscription_payments
      WHERE COALESCE(paid_at, created_at) >= ${from} AND COALESCE(paid_at, created_at) <= ${to} AND status = 'captured'`),
  ]);

  const subRevDayRows = (await db.execute(sql`
    SELECT to_char(COALESCE(paid_at, created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
           COALESCE(SUM(amount_cents),0)::int AS c
    FROM subscription_payments
    WHERE COALESCE(paid_at, created_at) >= ${from} AND COALESCE(paid_at, created_at) <= ${to} AND status = 'captured'
    GROUP BY 1`)) as unknown as { rows: Array<{ day: string; c: number }> };
  const subRevMap = new Map(subRevDayRows.rows.map((r) => [r.day, num(r.c)]));
  const subscriptionRevenueByDay = fillDays(from, to, subRevMap).map((d) => ({
    day: d.day,
    revenueCents: subRevMap.get(d.day) ?? 0,
  }));

  // ── Industry intelligence (opted-in organisations only) ────────────────────
  const industryInsufficient = optedInOrgs.length < SUPPRESSION_THRESHOLD;
  let industry: Record<string, unknown>;
  if (industryInsufficient) {
    industry = {
      status: "insufficient_opted_in_organisations",
      deviceCategories: [],
      faultCategories: [],
      replacedComponents: [],
      warrantyClaimsByMonth: [],
      warrantyClaimCount: null,
      averageTurnaroundHours: null,
      completionRate: null,
      ticketsCreated: null,
      ticketsCompleted: null,
      averageBilledCents: null,
      totalBilledCents: null,
    };
  } else {
    const orgFilter = inArray(repairTickets.organisationId, optedInIds);
    const rangeFilter = and(gte(repairTickets.createdAt, from), lte(repairTickets.createdAt, to), isNull(repairTickets.deletedAt));

    const deviceRows = await db
      .select({ label: devices.type, organisationId: repairTickets.organisationId })
      .from(repairTickets)
      .innerJoin(devices, sql`${devices.id} = ${repairTickets.deviceId}`)
      .where(and(orgFilter, rangeFilter));

    const faultSourceRows = await db
      .select({ organisationId: repairTickets.organisationId, reportedProblem: repairTickets.reportedProblem })
      .from(repairTickets)
      .where(and(orgFilter, rangeFilter));

    const createdRows = await db
      .select({ status: repairTickets.status })
      .from(repairTickets)
      .where(and(orgFilter, rangeFilter));

    const completedRows = await db
      .select({ createdAt: repairTickets.createdAt, completedAt: repairTickets.completedAt })
      .from(repairTickets)
      .where(
        and(
          orgFilter,
          isNotNull(repairTickets.completedAt),
          gte(repairTickets.completedAt, from),
          lte(repairTickets.completedAt, to),
          isNull(repairTickets.deletedAt),
        ),
      );
    const avgTurnaroundHours = completedRows.length
      ? completedRows.reduce(
          (sum, r) => sum + (r.completedAt!.getTime() - r.createdAt.getTime()) / 3_600_000,
          0,
        ) / completedRows.length
      : null;

    const billedRows = await db
      .select({ totalCents: invoices.totalCents })
      .from(invoices)
      .where(
        and(
          inArray(invoices.organisationId, optedInIds),
          isNotNull(invoices.issuedAt),
          gte(invoices.issuedAt, from),
          lte(invoices.issuedAt, to),
          sql`${invoices.status} <> 'void'`,
          isNull(invoices.deletedAt),
        ),
      );
    const totalBilledCents = billedRows.reduce((s, r) => s + r.totalCents, 0);

    const partRows = await db
      .select({ organisationId: ticketParts.organisationId, category: inventoryItems.category, qty: ticketParts.qty })
      .from(ticketParts)
      .innerJoin(inventoryItems, sql`${inventoryItems.id} = ${ticketParts.inventoryItemId}`)
      .where(
        and(
          inArray(ticketParts.organisationId, optedInIds),
          sql`${ticketParts.status} = 'applied'`,
          gte(ticketParts.createdAt, from),
          lte(ticketParts.createdAt, to),
        ),
      );

    // Warranty claims: a ticket whose device had a completed repair still
    // under warranty at this ticket's creation time.
    const completedForWarranty = await db
      .select({
        id: repairTickets.id,
        deviceId: repairTickets.deviceId,
        createdAt: repairTickets.createdAt,
        warrantyExpiresAt: repairTickets.warrantyExpiresAt,
      })
      .from(repairTickets)
      .where(
        and(
          inArray(repairTickets.organisationId, optedInIds),
          sql`${repairTickets.status} = 'completed'`,
          isNotNull(repairTickets.warrantyExpiresAt),
          isNull(repairTickets.deletedAt),
        ),
      );
    const rangeTickets = await db
      .select({
        id: repairTickets.id,
        deviceId: repairTickets.deviceId,
        organisationId: repairTickets.organisationId,
        createdAt: repairTickets.createdAt,
      })
      .from(repairTickets)
      .where(and(orgFilter, rangeFilter));
    const claimRows: Array<{ label: string; organisationId: string }> = [];
    for (const t of rangeTickets) {
      const isClaim = completedForWarranty.some(
        (c) =>
          c.deviceId === t.deviceId &&
          c.id !== t.id &&
          c.createdAt.getTime() < t.createdAt.getTime() &&
          c.warrantyExpiresAt!.getTime() >= t.createdAt.getTime(),
      );
      if (isClaim) claimRows.push({ label: dayKey(t.createdAt).slice(0, 7), organisationId: t.organisationId });
    }

    const ticketsCreated = createdRows.length;
    const ticketsCompleted = createdRows.filter((r) => r.status === "completed").length;
    industry = {
      status: "ok",
      deviceCategories: aggregateRows(deviceRows),
      faultCategories: aggregateRows(
        faultSourceRows.map((r) => ({ label: classifyFault(r.reportedProblem), organisationId: r.organisationId })),
      ),
      replacedComponents: aggregateRows(
        partRows.map((r) => ({ label: r.category ?? "Uncategorised", organisationId: r.organisationId, weight: r.qty })),
      ),
      warrantyClaimsByMonth: aggregateRows(claimRows),
      warrantyClaimCount: claimRows.length,
      averageTurnaroundHours: avgTurnaroundHours === null ? null : Math.round(avgTurnaroundHours * 10) / 10,
      completionRate: ticketsCreated ? ticketsCompleted / ticketsCreated : null,
      ticketsCreated,
      ticketsCompleted,
      averageBilledCents: billedRows.length ? Math.round(totalBilledCents / billedRows.length) : null,
      totalBilledCents,
    };
  }

  // ── Product intelligence ───────────────────────────────────────────────────
  const auditRows = await db
    .select({ action: auditLogs.action, organisationId: auditLogs.organisationId })
    .from(auditLogs)
    .where(and(gte(auditLogs.createdAt, from), lte(auditLogs.createdAt, to)));
  const featureMap = new Map<string, { events: number; orgs: Set<string> }>();
  for (const r of auditRows) {
    const prefix = r.action.split(".")[0];
    const label = FEATURE_LABELS[prefix];
    if (!label) continue;
    const agg = featureMap.get(label) ?? { events: 0, orgs: new Set<string>() };
    agg.events += 1;
    agg.orgs.add(r.organisationId);
    featureMap.set(label, agg);
  }
  const featureUsage = [...featureMap.entries()]
    .map(([feature, agg]) => ({
      feature,
      events: agg.events,
      organisations: agg.orgs.size,
      adoptionRate: orgRows.length ? agg.orgs.size / orgRows.length : 0,
    }))
    .sort((a, b) => b.events - a.events);

  const failedNotifications = await scalar(sql`SELECT count(*)::int AS c FROM notifications
    WHERE status = 'failed' AND created_at >= ${from} AND created_at <= ${to}`);

  // ── Previous-period comparison ─────────────────────────────────────────────
  const [newUsersPrev, newOrgsPrev, ticketsPrev, subRevenuePrev] = await Promise.all([
    scalar(sql`SELECT count(*)::int AS c FROM users WHERE created_at >= ${prevFrom} AND created_at <= ${prevTo}`),
    scalar(sql`SELECT count(*)::int AS c FROM organisations WHERE deleted_at IS NULL AND created_at >= ${prevFrom} AND created_at <= ${prevTo}`),
    scalar(sql`SELECT count(*)::int AS c FROM repair_tickets WHERE deleted_at IS NULL AND created_at >= ${prevFrom} AND created_at <= ${prevTo}`),
    scalar(sql`SELECT COALESCE(SUM(amount_cents),0)::int AS c FROM subscription_payments
      WHERE COALESCE(paid_at, created_at) >= ${prevFrom} AND COALESCE(paid_at, created_at) <= ${prevTo} AND status = 'captured'`),
  ]);
  const deltaPct = (current: number, previous: number) =>
    previous ? Math.round(((current - previous) / previous) * 1000) / 10 : null;

  return {
    generatedAt: new Date().toISOString(),
    range: { from: from.toISOString(), to: to.toISOString(), days: Math.round(durationMs / DAY_MS) },
    privacy: {
      optedInOrganisations: optedInOrgs.length,
      suppressionThreshold: SUPPRESSION_THRESHOLD,
      note: "Industry breakdowns include only opted-in organisations and suppress categories contributed by fewer than 5 organisations.",
    },
    platform: {
      totalUsers,
      totalOrganisations: orgRows.length,
      activeOrganisations,
      dailyActiveUsers: dau,
      weeklyActiveUsers: wau,
      monthlyActiveUsers: mau,
      newUsers,
      newOrganisations,
      registrationsByDay,
      retention: {
        cohortUsers: cohortRows.length,
        retainedUsers: retainedRows.length,
        rate: retentionRate,
      },
    },
    commercial: {
      payingOrganisations: paying.length,
      mrrCents,
      arrCents: mrrCents * 12,
      conversionRate: orgRows.length ? paying.length / orgRows.length : null,
      distribution,
      churnedOrganisations: churned,
      churnRate: payingAtStart ? churned / payingAtStart : null,
      paymentFailures,
      subscriptionRevenueCents,
    },
    industry,
    product: {
      featureUsage,
      processingErrors: {
        failedNotifications,
        paymentFailures,
        total: failedNotifications + paymentFailures,
      },
      performance: metricsSnapshot(),
      feedback: {
        collected: false,
        count: 0,
        note: "Rebench does not currently collect structured customer feedback, so there is nothing genuine to display here yet.",
      },
    },
    trends: {
      ticketsByDay,
      subscriptionRevenueByDay,
    },
    comparison: {
      newUsers: { current: newUsers, previous: newUsersPrev, deltaPct: deltaPct(newUsers, newUsersPrev) },
      newOrganisations: { current: newOrganisations, previous: newOrgsPrev, deltaPct: deltaPct(newOrganisations, newOrgsPrev) },
      ticketsCreated: { current: ticketsByDay.reduce((s, d) => s + d.count, 0), previous: ticketsPrev, deltaPct: deltaPct(ticketsByDay.reduce((s, d) => s + d.count, 0), ticketsPrev) },
      subscriptionRevenueCents: { current: subscriptionRevenueCents, previous: subRevenuePrev, deltaPct: deltaPct(subscriptionRevenueCents, subRevenuePrev) },
    },
    plans: PLANS,
  };
}

export type IntelligenceStats = Awaited<ReturnType<typeof computeIntelligenceStats>>;
 const __statsTableRefs = {
  intelligenceSessions,
  billingEvents,
  notifications,
  subscriptionPayments,
};
