import { Router, type Request, type Response } from "express";
import { and, count, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  inventoryItems,
  invoices,
  payments,
  quotations,
  repairTickets,
  ticketParts,
  users,
} from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { badRequest, planLimit } from "../lib/errors.js";
import { effectivePlan } from "../billing/plans.js";
import { getOrgRow } from "./helpers.js";

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

function parseRange(req: Request): { from: Date; to: Date } {
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  const from = req.query.from
    ? new Date(String(req.query.from))
    : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw badRequest("from/to must be ISO dates");
  }
  if (from > to) throw badRequest("from must be before to");
  return { from, to };
}

dashboardRouter.get("/", requirePermission("report:basic"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const { from, to } = parseRange(req);
  const db = getDb();
  const org = await getOrgRow(db, orgId);
  const plan = effectivePlan(org);
  const advanced = plan.analytics === "advanced";

  const [
    activeRows,
    completedRows,
    pendingQuoteRows,
    outstandingRows,
    revenueRows,
    turnaroundRows,
    lowStock,
    workload,
    byStatus,
    revenueByDay,
  ] = await Promise.all([
    db
      .select({ value: count() })
      .from(repairTickets)
      .where(
        and(
          eq(repairTickets.organisationId, orgId),
          isNull(repairTickets.deletedAt),
          sql`${repairTickets.status} NOT IN ('completed', 'cancelled')`,
        ),
      ),
    db
      .select({ value: count() })
      .from(repairTickets)
      .where(
        and(
          eq(repairTickets.organisationId, orgId),
          isNull(repairTickets.deletedAt),
          eq(repairTickets.status, "completed"),
          gte(repairTickets.completedAt, from),
          lte(repairTickets.completedAt, to),
        ),
      ),
    db
      .select({ value: count() })
      .from(quotations)
      .where(and(eq(quotations.organisationId, orgId), eq(quotations.status, "sent"))),
    db
      .select({
        value: sql<number>`coalesce(sum(${invoices.totalCents} - ${invoices.amountPaidCents}), 0)`,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.organisationId, orgId),
          isNull(invoices.deletedAt),
          sql`${invoices.status} IN ('issued', 'partially_paid', 'overdue')`,
        ),
      ),
    db
      .select({
        value: sql<number>`coalesce(sum(case when ${payments.type} = 'payment' then ${payments.amountCents} else -${payments.amountCents} end), 0)`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.organisationId, orgId),
          eq(payments.status, "completed"),
          gte(payments.paidAt, from),
          lte(payments.paidAt, to),
        ),
      ),
    db
      .select({
        value: sql<number | null>`avg(extract(epoch from (${repairTickets.completedAt} - ${repairTickets.createdAt})) / 3600.0)`,
      })
      .from(repairTickets)
      .where(
        and(
          eq(repairTickets.organisationId, orgId),
          eq(repairTickets.status, "completed"),
          gte(repairTickets.completedAt, from),
          lte(repairTickets.completedAt, to),
        ),
      ),
    db
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.organisationId, orgId),
          isNull(inventoryItems.deletedAt),
          sql`${inventoryItems.quantity} <= ${inventoryItems.minStock}`,
        ),
      )
      .orderBy(inventoryItems.name)
      .limit(20),
    db
      .select({
        technicianId: users.id,
        technicianName: users.name,
        role: users.role,
        openTickets: sql<number>`count(${repairTickets.id}) filter (where ${repairTickets.status} not in ('completed','cancelled'))`,
      })
      .from(users)
      .leftJoin(
        repairTickets,
        and(eq(repairTickets.assignedTechnicianId, users.id), eq(repairTickets.organisationId, orgId)),
      )
      .where(and(eq(users.organisationId, orgId), isNull(users.disabledAt)))
      .groupBy(users.id, users.name, users.role)
      .orderBy(desc(sql`count(${repairTickets.id})`)),
    db
      .select({ status: repairTickets.status, value: count() })
      .from(repairTickets)
      .where(and(eq(repairTickets.organisationId, orgId), isNull(repairTickets.deletedAt)))
      .groupBy(repairTickets.status),
    db
      .select({
        day: sql<string>`to_char(date_trunc('day', ${payments.paidAt}), 'YYYY-MM-DD')`,
        value: sql<number>`coalesce(sum(case when ${payments.type} = 'payment' then ${payments.amountCents} else -${payments.amountCents} end), 0)`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.organisationId, orgId),
          eq(payments.status, "completed"),
          gte(payments.paidAt, from),
          lte(payments.paidAt, to),
        ),
      )
      .groupBy(sql`date_trunc('day', ${payments.paidAt})`)
      .orderBy(sql`date_trunc('day', ${payments.paidAt})`),
  ]);

  let profitability: unknown = null;
  if (advanced) {
    const rows = await db
      .select({
        ticketId: repairTickets.id,
        ticketNumber: repairTickets.number,
        internalLabourCostCents: repairTickets.internalLabourCostCents,
        completedAt: repairTickets.completedAt,
      })
      .from(repairTickets)
      .where(
        and(
          eq(repairTickets.organisationId, orgId),
          eq(repairTickets.status, "completed"),
          gte(repairTickets.completedAt, from),
          lte(repairTickets.completedAt, to),
        ),
      )
      .orderBy(desc(repairTickets.completedAt))
      .limit(100);
    const enriched = [];
    let totalProfit = 0;
    for (const r of rows) {
      const [invRows, partRows] = await Promise.all([
        db
          .select({ value: sql<number>`coalesce(sum(${invoices.totalCents}),0)` })
          .from(invoices)
          .where(and(eq(invoices.ticketId, r.ticketId), eq(invoices.organisationId, orgId), isNull(invoices.deletedAt))),
        db
          .select({ value: sql<number>`coalesce(sum(${ticketParts.qty} * ${ticketParts.unitCostCents}),0)` })
          .from(ticketParts)
          .where(and(eq(ticketParts.ticketId, r.ticketId), eq(ticketParts.status, "applied"))),
      ]);
      const invoiceCents = Number(invRows[0]?.value ?? 0);
      const partsCostCents = Number(partRows[0]?.value ?? 0);
      const grossProfitCents = invoiceCents - partsCostCents - r.internalLabourCostCents;
      totalProfit += grossProfitCents;
      enriched.push({ ...r, invoiceCents, partsCostCents, grossProfitCents });
    }
    profitability = { tickets: enriched, totalGrossProfitCents: totalProfit };
  }

  res.json({
    range: { from, to },
    plan: plan.id,
    activeTickets: Number(activeRows[0]?.value ?? 0),
    completedInRange: Number(completedRows[0]?.value ?? 0),
    pendingQuotations: Number(pendingQuoteRows[0]?.value ?? 0),
    outstandingCents: Number(outstandingRows[0]?.value ?? 0),
    revenueCents: Number(revenueRows[0]?.value ?? 0),
    avgTurnaroundHours: turnaroundRows[0]?.value === null ? null : Number(turnaroundRows[0]?.value),
    lowStockItems: lowStock.map((i) => ({
      id: i.id,
      name: i.name,
      sku: i.sku,
      quantity: i.quantity,
      minStock: i.minStock,
      suggestedReorderQty: Math.max(0, i.minStock * 2 - i.quantity),
    })),
    technicianWorkload: workload.map((w) => ({ ...w, openTickets: Number(w.openTickets ?? 0) })),
    ticketsByStatus: byStatus.map((s) => ({ status: s.status, count: Number(s.value) })),
    revenueByDay: revenueByDay.map((d) => ({ day: d.day, revenueCents: Number(d.value) })),
    profitability,
    profitabilityAvailable: advanced,
  });
});

// Advanced profitability as its own gated endpoint (used by Reports page).
dashboardRouter.get("/profitability", requirePermission("report:advanced"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const org = await getOrgRow(getDb(), orgId);
  const plan = effectivePlan(org);
  if (plan.analytics !== "advanced") {
    throw planLimit("Profitability reporting is available on Pro and Business plans. Upgrade to unlock it.");
  }
  const { from, to } = parseRange(req);
  const db = getDb();
  const rows = await db
    .select({
      ticketId: repairTickets.id,
      ticketNumber: repairTickets.number,
      internalLabourCostCents: repairTickets.internalLabourCostCents,
      completedAt: repairTickets.completedAt,
    })
    .from(repairTickets)
    .where(
      and(
        eq(repairTickets.organisationId, orgId),
        eq(repairTickets.status, "completed"),
        gte(repairTickets.completedAt, from),
        lte(repairTickets.completedAt, to),
      ),
    )
    .orderBy(desc(repairTickets.completedAt))
    .limit(200);
  const tickets = [];
  let total = 0;
  for (const r of rows) {
    const [invRows, partRows] = await Promise.all([
      db.select({ value: sql<number>`coalesce(sum(${invoices.totalCents}),0)` }).from(invoices)
        .where(and(eq(invoices.ticketId, r.ticketId), eq(invoices.organisationId, orgId), isNull(invoices.deletedAt))),
      db.select({ value: sql<number>`coalesce(sum(${ticketParts.qty} * ${ticketParts.unitCostCents}),0)` }).from(ticketParts)
        .where(and(eq(ticketParts.ticketId, r.ticketId), eq(ticketParts.status, "applied"))),
    ]);
    const invoiceCents = Number(invRows[0]?.value ?? 0);
    const partsCostCents = Number(partRows[0]?.value ?? 0);
    const grossProfitCents = invoiceCents - partsCostCents - r.internalLabourCostCents;
    total += grossProfitCents;
    tickets.push({ ...r, invoiceCents, partsCostCents, grossProfitCents });
  }
  res.json({ tickets, totalGrossProfitCents: total, range: { from, to } });
});
