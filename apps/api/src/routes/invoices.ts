import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { computeTotals, formatINR } from "@rebench/shared";
import { getDb } from "../db/client.js";
import {
  customers,
  inventoryItems,
  invoiceLines,
  invoices,
  organisations,
  payments,
  repairTickets,
} from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { pagination, validateBody } from "../middleware/validate.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { logAudit } from "../lib/audit.js";
import { notifyCustomer } from "../lib/notify.js";
import { renderPdf } from "../lib/pdf.js";
import { getOrgRow, nextDocumentNumber } from "./helpers.js";

const lineSchema = z.object({
  kind: z.enum(["labour", "part", "service", "fee"]).default("labour"),
  description: z.string().trim().min(1).max(300),
  qty: z.number().int().positive().max(100000).default(1),
  unitPriceCents: z.number().int().min(0),
  costPriceCents: z.number().int().min(0).optional(),
  inventoryItemId: z.string().uuid().optional().nullable(),
});
const invoiceCreateSchema = z.object({
  customerId: z.string().uuid().optional(),
  ticketId: z.string().uuid().optional().nullable(),
  lines: z.array(lineSchema).min(1).max(200),
  discountCents: z.number().int().min(0).default(0),
  taxRateBps: z.number().int().min(0).max(10000).optional(),
  dueAt: z.string().datetime().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  issueImmediately: z.boolean().default(false),
});
const paymentSchema = z.object({
  amountCents: z.number().int().positive(),
  method: z.enum(["cash", "card", "upi", "bank_transfer", "razorpay", "other"]).default("cash"),
  reference: z.string().trim().max(200).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  paidAt: z.string().datetime().optional(),
});

export const invoicesRouter = Router();
invoicesRouter.use(requireAuth);

async function invoiceInOrg(invoiceId: string, orgId: string) {
  const rows = await getDb()
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.organisationId, orgId), isNull(invoices.deletedAt)))
    .limit(1);
  if (!rows[0]) throw notFound("Invoice not found");
  return rows[0];
}

async function withLines(invoice: typeof invoices.$inferSelect) {
  const lines = await getDb()
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, invoice.id))
    .orderBy(asc(invoiceLines.sortOrder));
  const pays = await getDb()
    .select()
    .from(payments)
    .where(eq(payments.invoiceId, invoice.id))
    .orderBy(desc(payments.paidAt));
  return { ...invoice, lines, payments: pays };
}

async function refreshOverdue(invoice: typeof invoices.$inferSelect) {
  if (
    (invoice.status === "issued" || invoice.status === "partially_paid") &&
    invoice.dueAt &&
    invoice.dueAt.getTime() < Date.now()
  ) {
    const status = invoice.status === "partially_paid" ? "overdue" : "overdue";
    await getDb().update(invoices).set({ status, updatedAt: new Date() }).where(eq(invoices.id, invoice.id));
    return { ...invoice, status: status as typeof invoice.status };
  }
  return invoice;
}

invoicesRouter.get("/", requirePermission("invoice:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const orgId = req.auth!.organisationId;
  const conditions = [eq(invoices.organisationId, orgId), isNull(invoices.deletedAt)];
  if (req.query.status) conditions.push(eq(invoices.status, String(req.query.status) as never));
  if (req.query.customerId) conditions.push(eq(invoices.customerId, String(req.query.customerId)));
  if (req.query.ticketId) conditions.push(eq(invoices.ticketId, String(req.query.ticketId)));
  const rows = await getDb().select().from(invoices).where(and(...conditions)).orderBy(desc(invoices.createdAt)).limit(limit).offset(offset);
  const refreshed = await Promise.all(rows.map(refreshOverdue));
  const detailed = await Promise.all(refreshed.map(withLines));
  res.json({ invoices: detailed });
});

invoicesRouter.post("/", requirePermission("invoice:create"), validateBody(invoiceCreateSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as z.infer<typeof invoiceCreateSchema>;
  const db = getDb();
  const invoice = await db.transaction(async (tx) => {
    const org = await getOrgRow(tx, orgId);
    let customerId = body.customerId;
    if (body.ticketId) {
      const t = await tx.select().from(repairTickets)
        .where(and(eq(repairTickets.id, body.ticketId), eq(repairTickets.organisationId, orgId), isNull(repairTickets.deletedAt))).limit(1);
      if (!t[0]) throw notFound("Repair ticket not found");
      customerId = customerId ?? t[0].customerId;
    }
    if (!customerId) throw badRequest("customerId is required when no ticketId is given");
    const cust = await tx.select({ id: customers.id }).from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.organisationId, orgId), isNull(customers.deletedAt))).limit(1);
    if (!cust[0]) throw notFound("Customer not found");

    const lines = [];
    for (const line of body.lines) {
      let cost = line.costPriceCents ?? 0;
      if (line.inventoryItemId) {
        const item = await tx.select().from(inventoryItems)
          .where(and(eq(inventoryItems.id, line.inventoryItemId), eq(inventoryItems.organisationId, orgId), isNull(inventoryItems.deletedAt))).limit(1);
        if (!item[0]) throw badRequest(`Inventory item ${line.inventoryItemId} not found`);
        cost = item[0].costPriceCents;
      }
      lines.push({ ...line, costPriceCents: cost });
    }
    const taxRateBps = body.taxRateBps ?? org.taxRateBps;
    const totals = computeTotals(lines, body.discountCents ?? 0, taxRateBps);
    const number = await nextDocumentNumber(tx, orgId, "invoice");
    const [row] = await tx.insert(invoices).values({
      organisationId: orgId,
      number,
      ticketId: body.ticketId ?? null,
      customerId,
      status: body.issueImmediately ? "issued" : "draft",
      subtotalCents: totals.subtotalCents,
      discountCents: totals.discountCents,
      taxRateBps,
      taxCents: totals.taxCents,
      totalCents: totals.totalCents,
      amountPaidCents: 0,
      notes: body.notes ?? null,
      issuedAt: body.issueImmediately ? new Date() : null,
      dueAt: body.dueAt ? new Date(body.dueAt) : null,
      createdById: req.auth!.userId,
    }).returning();
    await tx.insert(invoiceLines).values(lines.map((l, i) => ({
      organisationId: orgId,
      invoiceId: row.id,
      kind: l.kind,
      description: l.description,
      qty: l.qty,
      unitPriceCents: l.unitPriceCents,
      costPriceCents: l.costPriceCents,
      inventoryItemId: l.inventoryItemId ?? null,
      sortOrder: i,
    })));
    return row;
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "invoice.created", entityType: "invoice", entityId: invoice.id, metadata: { number: invoice.number }, ipAddress: req.ip ?? null });
  res.status(201).json({ invoice: await withLines(invoice) });
});

invoicesRouter.get("/:id", requirePermission("invoice:read"), async (req: Request, res: Response) => {
  const invoice = await refreshOverdue(await invoiceInOrg(String(req.params.id), req.auth!.organisationId));
  res.json({ invoice: await withLines(invoice) });
});

invoicesRouter.post("/:id/issue", requirePermission("invoice:issue"), async (req: Request, res: Response) => {
  const invoice = await invoiceInOrg(String(req.params.id), req.auth!.organisationId);
  if (invoice.status !== "draft") throw conflict(`Invoice in status "${invoice.status}" cannot be issued`);
  const [row] = await getDb().update(invoices)
    .set({ status: "issued", issuedAt: new Date(), updatedAt: new Date() })
    .where(eq(invoices.id, invoice.id)).returning();
  res.json({ invoice: await withLines(row) });
});

invoicesRouter.post("/:id/void", requirePermission("invoice:update"), async (req: Request, res: Response) => {
  const invoice = await invoiceInOrg(String(req.params.id), req.auth!.organisationId);
  if (invoice.amountPaidCents > 0) throw conflict("An invoice with payments cannot be voided; record a refund instead");
  if (invoice.status === "paid" || invoice.status === "void") throw conflict(`Invoice in status "${invoice.status}" cannot be voided`);
  const [row] = await getDb().update(invoices).set({ status: "void", updatedAt: new Date() }).where(eq(invoices.id, invoice.id)).returning();
  res.json({ invoice: await withLines(row) });
});

// Record a payment (partial payments supported; overpayment rejected).
invoicesRouter.post("/:id/payments", requirePermission("payment:create"), validateBody(paymentSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as z.infer<typeof paymentSchema>;
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const rows = await tx.select().from(invoices)
      .where(and(eq(invoices.id, String(req.params.id)), eq(invoices.organisationId, orgId), isNull(invoices.deletedAt))).for("update").limit(1);
    const invoice = rows[0];
    if (!invoice) throw notFound("Invoice not found");
    if (!["issued", "partially_paid", "overdue"].includes(invoice.status)) {
      throw conflict(`Payments cannot be recorded on an invoice with status "${invoice.status}"`);
    }
    const balance = invoice.totalCents - invoice.amountPaidCents;
    if (body.amountCents > balance) {
      throw badRequest(
        `Payment of ${formatINR(body.amountCents)} exceeds the outstanding balance of ${formatINR(balance)}`,
      );
    }
    const [payment] = await tx.insert(payments).values({
      organisationId: orgId,
      invoiceId: invoice.id,
      type: "payment",
      method: body.method,
      amountCents: body.amountCents,
      status: "completed",
      reference: body.reference ?? null,
      notes: body.notes ?? null,
      paidAt: body.paidAt ? new Date(body.paidAt) : new Date(),
      recordedById: req.auth!.userId,
    }).returning();
    const newPaid = invoice.amountPaidCents + body.amountCents;
    const newStatus = newPaid >= invoice.totalCents ? "paid" : "partially_paid";
    const [updated] = await tx.update(invoices)
      .set({ amountPaidCents: newPaid, status: newStatus, updatedAt: new Date() })
      .where(eq(invoices.id, invoice.id)).returning();
    return { payment, invoice: updated };
  });
  const [customer] = await db.select().from(customers).where(eq(customers.id, result.invoice.customerId)).limit(1);
  const balance = result.invoice.totalCents - result.invoice.amountPaidCents;
  await notifyCustomer({
    organisationId: orgId,
    ticketId: result.invoice.ticketId,
    type: "payment_confirmation",
    recipient: customer?.email,
    subject: `Payment received for invoice ${result.invoice.number}`,
    body: `Hi ${customer?.name ?? "there"},\n\nThank you — we've recorded ${formatINR(body.amountCents)} against invoice ${result.invoice.number} via ${body.method}.${balance > 0 ? `\nOutstanding balance: ${formatINR(balance)}.` : "\nThis invoice is now fully paid."}`,
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "payment.recorded", entityType: "invoice", entityId: result.invoice.id, metadata: { amountCents: body.amountCents, method: body.method }, ipAddress: req.ip ?? null });
  res.status(201).json({ payment: result.payment, invoice: await withLines(result.invoice) });
});

// Refund: creates a refund payment row and reduces amount paid.
invoicesRouter.post("/:id/refunds", requirePermission("payment:refund"), validateBody(paymentSchema.omit({ method: true }).extend({
  method: z.enum(["cash", "card", "upi", "bank_transfer", "razorpay", "other"]).default("cash"),
  reason: z.string().trim().min(1).max(1000),
})), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as z.infer<typeof paymentSchema> & { reason: string };
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const rows = await tx.select().from(invoices)
      .where(and(eq(invoices.id, String(req.params.id)), eq(invoices.organisationId, orgId), isNull(invoices.deletedAt))).for("update").limit(1);
    const invoice = rows[0];
    if (!invoice) throw notFound("Invoice not found");
    if (body.amountCents > invoice.amountPaidCents) {
      throw badRequest(`Refund of ${formatINR(body.amountCents)} exceeds the amount paid (${formatINR(invoice.amountPaidCents)})`);
    }
    const [payment] = await tx.insert(payments).values({
      organisationId: orgId,
      invoiceId: invoice.id,
      type: "refund",
      method: body.method,
      amountCents: body.amountCents,
      status: "completed",
      reference: body.reference ?? null,
      notes: body.reason,
      paidAt: body.paidAt ? new Date(body.paidAt) : new Date(),
      recordedById: req.auth!.userId,
    }).returning();
    const newPaid = invoice.amountPaidCents - body.amountCents;
    const refunds = await tx.select().from(payments)
      .where(and(eq(payments.invoiceId, invoice.id), eq(payments.type, "refund")));
    const refundTotal = refunds.reduce((s, p) => s + p.amountCents, 0);
    const newStatus = newPaid === 0 && refundTotal > 0 ? "refunded" : newPaid >= invoice.totalCents ? "paid" : newPaid > 0 ? "partially_paid" : "issued";
    const [updated] = await tx.update(invoices)
      .set({ amountPaidCents: newPaid, status: newStatus, updatedAt: new Date() })
      .where(eq(invoices.id, invoice.id)).returning();
    return { payment, invoice: updated };
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "payment.refunded", entityType: "invoice", entityId: result.invoice.id, metadata: { amountCents: body.amountCents, reason: body.reason }, ipAddress: req.ip ?? null });
  res.status(201).json({ payment: result.payment, invoice: await withLines(result.invoice) });
});

invoicesRouter.get("/:id/pdf", requirePermission("invoice:pdf"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const invoice = await invoiceInOrg(String(req.params.id), orgId);
  const detailed = await withLines(invoice);
  const [orgRows, custRows] = await Promise.all([
    getDb().select().from(organisations).where(eq(organisations.id, orgId)).limit(1),
    getDb().select().from(customers).where(eq(customers.id, invoice.customerId)).limit(1),
  ]);
  const org = orgRows[0];
  const customer = custRows[0];
  const buffer = await renderPdf({
    title: "Invoice",
    number: invoice.number,
    organisationName: org.name,
    organisationEmail: org.email,
    organisationPhone: org.phone,
    organisationAddress: org.address,
    gstin: org.gstin,
    customerName: customer?.name ?? "Customer",
    customerContact: [customer?.phone, customer?.email].filter(Boolean).join(" · ") || null,
    date: invoice.issuedAt ?? invoice.createdAt,
    dueOrValidDate: invoice.dueAt,
    lines: detailed.lines,
    subtotalCents: invoice.subtotalCents,
    discountCents: invoice.discountCents,
    taxRateBps: invoice.taxRateBps,
    taxCents: invoice.taxCents,
    totalCents: invoice.totalCents,
    amountPaidCents: invoice.amountPaidCents,
    notes: invoice.notes,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${invoice.number}.pdf"`);
  res.send(buffer);
});

// Org-wide payments feed (Payments page).
export const paymentsRouter = Router();
paymentsRouter.use(requireAuth);
paymentsRouter.get("/", requirePermission("payment:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const rows = await getDb()
    .select({
      payment: payments,
      invoice: { id: invoices.id, number: invoices.number, totalCents: invoices.totalCents, status: invoices.status },
      customer: { id: customers.id, name: customers.name },
    })
    .from(payments)
    .innerJoin(invoices, eq(payments.invoiceId, invoices.id))
    .innerJoin(customers, eq(invoices.customerId, customers.id))
    .where(eq(payments.organisationId, req.auth!.organisationId))
    .orderBy(desc(payments.paidAt))
    .limit(limit)
    .offset(offset);
  res.json({
    payments: rows.map((r) => ({ ...r.payment, invoice: r.invoice, customer: r.customer })),
  });
});
