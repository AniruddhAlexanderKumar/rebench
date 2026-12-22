import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { computeTotals } from "@rebench/shared";
import { getDb } from "../db/client.js";
import {
  customers,
  inventoryItems,
  invoices,
  invoiceLines,
  organisations,
  quotations,
  quotationLines,
  repairTickets,
} from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { pagination, validateBody } from "../middleware/validate.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { formatINR } from "@rebench/shared";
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

const quoteCreateSchema = z.object({
  ticketId: z.string().uuid().optional().nullable(),
  customerId: z.string().uuid().optional(),
  lines: z.array(lineSchema).min(1).max(200),
  discountCents: z.number().int().min(0).default(0),
  taxRateBps: z.number().int().min(0).max(10000).optional(),
  validUntil: z.string().datetime().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});
const quoteUpdateSchema = quoteCreateSchema.partial().extend({
  lines: z.array(lineSchema).min(1).max(200).optional(),
});

export const quotesRouter = Router();
quotesRouter.use(requireAuth);

async function resolveLineCosts(
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0],
  orgId: string,
  lines: z.infer<typeof lineSchema>[],
) {
  const resolved = [];
  for (const line of lines) {
    let cost = line.costPriceCents ?? 0;
    let itemId: string | null = line.inventoryItemId ?? null;
    if (itemId) {
      const rows = await tx
        .select()
        .from(inventoryItems)
        .where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.organisationId, orgId), isNull(inventoryItems.deletedAt)))
        .limit(1);
      if (!rows[0]) throw badRequest(`Inventory item ${itemId} not found in this organisation`);
      cost = rows[0].costPriceCents;
    }
    resolved.push({ ...line, costPriceCents: cost, inventoryItemId: itemId });
  }
  return resolved;
}

async function quoteInOrg(quoteId: string, orgId: string) {
  const rows = await getDb()
    .select()
    .from(quotations)
    .where(and(eq(quotations.id, quoteId), eq(quotations.organisationId, orgId)))
    .limit(1);
  if (!rows[0]) throw notFound("Quotation not found");
  return rows[0];
}

async function expireIfNeeded(quote: typeof quotations.$inferSelect) {
  if (quote.status === "sent" && quote.validUntil && quote.validUntil.getTime() < Date.now()) {
    await getDb().update(quotations).set({ status: "expired", updatedAt: new Date() }).where(eq(quotations.id, quote.id));
    return { ...quote, status: "expired" as const };
  }
  return quote;
}

async function withLines(quote: typeof quotations.$inferSelect) {
  const lines = await getDb()
    .select()
    .from(quotationLines)
    .where(eq(quotationLines.quotationId, quote.id))
    .orderBy(asc(quotationLines.sortOrder));
  return { ...quote, lines };
}

quotesRouter.get("/", requirePermission("quote:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const orgId = req.auth!.organisationId;
  const conditions = [eq(quotations.organisationId, orgId)];
  if (req.query.status) conditions.push(eq(quotations.status, String(req.query.status) as never));
  if (req.query.ticketId) conditions.push(eq(quotations.ticketId, String(req.query.ticketId)));
  if (req.query.customerId) conditions.push(eq(quotations.customerId, String(req.query.customerId)));
  const rows = await getDb().select().from(quotations).where(and(...conditions)).orderBy(desc(quotations.createdAt)).limit(limit).offset(offset);
  const withExpiry = await Promise.all(rows.map(expireIfNeeded));
  // Attach line counts cheaply via per-quote fetch only for the page returned.
  const detailed = await Promise.all(withExpiry.map(withLines));
  res.json({ quotations: detailed });
});

quotesRouter.post("/", requirePermission("quote:create"), validateBody(quoteCreateSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as z.infer<typeof quoteCreateSchema>;
  const db = getDb();
  const quote = await db.transaction(async (tx) => {
    const org = await getOrgRow(tx, orgId);
    let customerId = body.customerId;
    let ticketId: string | null = body.ticketId ?? null;
    if (ticketId) {
      const t = await tx.select().from(repairTickets)
        .where(and(eq(repairTickets.id, ticketId), eq(repairTickets.organisationId, orgId), isNull(repairTickets.deletedAt))).limit(1);
      if (!t[0]) throw notFound("Repair ticket not found");
      customerId = customerId ?? t[0].customerId;
      if (body.customerId && body.customerId !== t[0].customerId) {
        throw badRequest("customerId does not match the ticket's customer");
      }
    }
    if (!customerId) throw badRequest("customerId is required when no ticketId is given");
    const cust = await tx.select({ id: customers.id }).from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.organisationId, orgId), isNull(customers.deletedAt))).limit(1);
    if (!cust[0]) throw notFound("Customer not found");

    const lines = await resolveLineCosts(tx, orgId, body.lines);
    const taxRateBps = body.taxRateBps ?? org.taxRateBps;
    const totals = computeTotals(lines, body.discountCents ?? 0, taxRateBps);
    const number = await nextDocumentNumber(tx, orgId, "quote");
    const [row] = await tx
      .insert(quotations)
      .values({
        organisationId: orgId,
        number,
        ticketId,
        customerId,
        status: "draft",
        validUntil: body.validUntil ? new Date(body.validUntil) : null,
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        taxRateBps,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        notes: body.notes ?? null,
        createdById: req.auth!.userId,
      })
      .returning();
    await tx.insert(quotationLines).values(
      lines.map((l, i) => ({
        organisationId: orgId,
        quotationId: row.id,
        kind: l.kind,
        description: l.description,
        qty: l.qty,
        unitPriceCents: l.unitPriceCents,
        costPriceCents: l.costPriceCents,
        inventoryItemId: l.inventoryItemId,
        sortOrder: i,
      })),
    );
    return row;
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "quote.created", entityType: "quotation", entityId: quote.id, metadata: { number: quote.number }, ipAddress: req.ip ?? null });
  res.status(201).json({ quotation: await withLines(quote) });
});

quotesRouter.get("/:id", requirePermission("quote:read"), async (req: Request, res: Response) => {
  const quote = await expireIfNeeded(await quoteInOrg(String(req.params.id), req.auth!.organisationId));
  res.json({ quotation: await withLines(quote) });
});

quotesRouter.patch("/:id", requirePermission("quote:update"), validateBody(quoteUpdateSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as z.infer<typeof quoteUpdateSchema>;
  const db = getDb();
  const updated = await db.transaction(async (tx) => {
    const rows = await tx.select().from(quotations)
      .where(and(eq(quotations.id, String(req.params.id)), eq(quotations.organisationId, orgId))).for("update").limit(1);
    const quote = rows[0];
    if (!quote) throw notFound("Quotation not found");
    if (!["draft", "rejected"].includes(quote.status)) {
      throw conflict("Only draft quotations can be edited. Create a revision instead.");
    }
    let totals = {
      subtotalCents: quote.subtotalCents,
      discountCents: quote.discountCents,
      taxCents: quote.taxCents,
      totalCents: quote.totalCents,
      taxRateBps: quote.taxRateBps,
    };
    if (body.lines) {
      const lines = await resolveLineCosts(tx, orgId, body.lines);
      const taxRateBps = body.taxRateBps ?? quote.taxRateBps;
      totals = { ...computeTotals(lines, body.discountCents ?? quote.discountCents, taxRateBps), taxRateBps };
      await tx.delete(quotationLines).where(eq(quotationLines.quotationId, quote.id));
      await tx.insert(quotationLines).values(
        lines.map((l, i) => ({
          organisationId: orgId,
          quotationId: quote.id,
          kind: l.kind,
          description: l.description,
          qty: l.qty,
          unitPriceCents: l.unitPriceCents,
          costPriceCents: l.costPriceCents,
          inventoryItemId: l.inventoryItemId,
          sortOrder: i,
        })),
      );
    }
    const [row] = await tx
      .update(quotations)
      .set({
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        taxRateBps: totals.taxRateBps,
        ...(body.validUntil !== undefined ? { validUntil: body.validUntil ? new Date(body.validUntil) : null } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.discountCents !== undefined && !body.lines
          ? (() => { const t = computeTotals(
              // Recompute from existing lines when only discount changed.
              [], body.discountCents, totals.taxRateBps);
              return { discountCents: t.discountCents }; })()
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(quotations.id, quote.id))
      .returning();
    // If discount changed without lines, recompute properly from stored lines.
    if (!body.lines && body.discountCents !== undefined) {
      const stored = await tx.select().from(quotationLines).where(eq(quotationLines.quotationId, quote.id));
      const t = computeTotals(stored, body.discountCents, totals.taxRateBps);
      const [fixed] = await tx.update(quotations).set({
        subtotalCents: t.subtotalCents, discountCents: t.discountCents,
        taxCents: t.taxCents, totalCents: t.totalCents, updatedAt: new Date(),
      }).where(eq(quotations.id, quote.id)).returning();
      return fixed;
    }
    return row;
  });
  res.json({ quotation: await withLines(updated) });
});

quotesRouter.post("/:id/send", requirePermission("quote:send"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const quote = await quoteInOrg(String(req.params.id), orgId);
  if (!["draft", "rejected"].includes(quote.status)) throw conflict(`Quotation in status "${quote.status}" cannot be sent`);
  const [row] = await getDb().update(quotations)
    .set({ status: "sent", sentAt: new Date(), updatedAt: new Date() })
    .where(eq(quotations.id, quote.id)).returning();
  const [customer] = await getDb().select().from(customers).where(eq(customers.id, quote.customerId)).limit(1);
  await notifyCustomer({
    organisationId: orgId,
    ticketId: quote.ticketId,
    type: "quotation_ready",
    recipient: customer?.email,
    subject: `Quotation ${quote.number} from your repair shop`,
    body: `Hi ${customer?.name ?? "there"},\n\nYour quotation ${quote.number} totalling ${formatINR(quote.totalCents)} is ready${quote.validUntil ? ` and valid until ${quote.validUntil.toLocaleDateString("en-IN")}` : ""}.\nPlease confirm approval with the shop so repair work can proceed.`,
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "quote.sent", entityType: "quotation", entityId: quote.id, ipAddress: req.ip ?? null });
  res.json({ quotation: await withLines(row) });
});

// Explicit staff-recorded customer approval (consent is never assumed).
quotesRouter.post("/:id/approve", requirePermission("quote:approve"), validateBody(z.object({
  method: z.enum(["in_person", "phone", "email", "customer_portal", "other"]),
  approvedByName: z.string().trim().min(1).max(160),
  note: z.string().trim().max(1000).optional(),
})), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as { method: string; approvedByName: string; note?: string };
  const quote = await expireIfNeeded(await quoteInOrg(String(req.params.id), orgId));
  if (quote.status === "expired") throw conflict("This quotation has expired. Create a revision.");
  if (quote.status !== "sent") throw conflict("Only a sent quotation can be approved");
  const [row] = await getDb().update(quotations).set({
    status: "approved",
    approvedAt: new Date(),
    approvedMethod: body.method,
    approvedByName: body.approvedByName,
    updatedAt: new Date(),
  }).where(eq(quotations.id, quote.id)).returning();
  const [customer] = await getDb().select().from(customers).where(eq(customers.id, quote.customerId)).limit(1);
  await notifyCustomer({
    organisationId: orgId,
    ticketId: quote.ticketId,
    type: "quotation_approved",
    recipient: customer?.email,
    subject: `Quotation ${quote.number} approved`,
    body: `Hi ${customer?.name ?? "there"},\n\nThank you — quotation ${quote.number} (${formatINR(quote.totalCents)}) has been recorded as approved via ${body.method.replace("_", " ")}. We'll proceed with the repair.`,
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "quote.approved", entityType: "quotation", entityId: quote.id, metadata: { method: body.method }, ipAddress: req.ip ?? null });
  res.json({ quotation: await withLines(row) });
});

quotesRouter.post("/:id/reject", requirePermission("quote:approve"), validateBody(z.object({
  reason: z.string().trim().max(1000).optional(),
})), async (req: Request, res: Response) => {
  const quote = await quoteInOrg(String(req.params.id), req.auth!.organisationId);
  if (!["sent", "draft"].includes(quote.status)) throw conflict(`Quotation in status "${quote.status}" cannot be rejected`);
  const [row] = await getDb().update(quotations).set({
    status: "rejected",
    rejectedAt: new Date(),
    rejectionReason: (req.body as { reason?: string }).reason ?? null,
    updatedAt: new Date(),
  }).where(eq(quotations.id, quote.id)).returning();
  res.json({ quotation: await withLines(row) });
});

// Revision: copy lines into a new draft quote; supersede the previous one.
quotesRouter.post("/:id/revise", requirePermission("quote:update"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const db = getDb();
  const created = await db.transaction(async (tx) => {
    const rows = await tx.select().from(quotations)
      .where(and(eq(quotations.id, String(req.params.id)), eq(quotations.organisationId, orgId))).for("update").limit(1);
    const old = rows[0];
    if (!old) throw notFound("Quotation not found");
    if (old.status === "converted") throw conflict("A converted quotation cannot be revised");
    const lines = await tx.select().from(quotationLines).where(eq(quotationLines.quotationId, old.id)).orderBy(asc(quotationLines.sortOrder));
    const number = await nextDocumentNumber(tx, orgId, "quote");
    const [row] = await tx.insert(quotations).values({
      organisationId: orgId,
      number,
      ticketId: old.ticketId,
      customerId: old.customerId,
      status: "draft",
      revisionNumber: old.revisionNumber + 1,
      revisionOfId: old.id,
      validUntil: old.validUntil,
      subtotalCents: old.subtotalCents,
      discountCents: old.discountCents,
      taxRateBps: old.taxRateBps,
      taxCents: old.taxCents,
      totalCents: old.totalCents,
      notes: old.notes,
      createdById: req.auth!.userId,
    }).returning();
    if (lines.length) {
      await tx.insert(quotationLines).values(lines.map((l) => ({
        organisationId: orgId,
        quotationId: row.id,
        kind: l.kind,
        description: l.description,
        qty: l.qty,
        unitPriceCents: l.unitPriceCents,
        costPriceCents: l.costPriceCents,
        inventoryItemId: l.inventoryItemId,
        sortOrder: l.sortOrder,
      })));
    }
    if (["sent", "approved", "rejected", "expired"].includes(old.status)) {
      await tx.update(quotations).set({ status: "superseded", updatedAt: new Date() }).where(eq(quotations.id, old.id));
    }
    return row;
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "quote.revised", entityType: "quotation", entityId: created.id, ipAddress: req.ip ?? null });
  res.status(201).json({ quotation: await withLines(created) });
});

// Convert an approved quotation into an issued invoice.
quotesRouter.post("/:id/convert-to-invoice", requirePermission("quote:convert"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const db = getDb();
  const invoice = await db.transaction(async (tx) => {
    const rows = await tx.select().from(quotations)
      .where(and(eq(quotations.id, String(req.params.id)), eq(quotations.organisationId, orgId))).for("update").limit(1);
    const quote = rows[0];
    if (!quote) throw notFound("Quotation not found");
    if (quote.status !== "approved") throw conflict("Only an approved quotation can be converted to an invoice");
    const lines = await tx.select().from(quotationLines).where(eq(quotationLines.quotationId, quote.id)).orderBy(asc(quotationLines.sortOrder));
    const number = await nextDocumentNumber(tx, orgId, "invoice");
    const [inv] = await tx.insert(invoices).values({
      organisationId: orgId,
      number,
      ticketId: quote.ticketId,
      quotationId: quote.id,
      customerId: quote.customerId,
      status: "issued",
      subtotalCents: quote.subtotalCents,
      discountCents: quote.discountCents,
      taxRateBps: quote.taxRateBps,
      taxCents: quote.taxCents,
      totalCents: quote.totalCents,
      amountPaidCents: 0,
      notes: quote.notes,
      issuedAt: new Date(),
      createdById: req.auth!.userId,
    }).returning();
    if (lines.length) {
      await tx.insert(invoiceLines).values(lines.map((l) => ({
        organisationId: orgId,
        invoiceId: inv.id,
        kind: l.kind,
        description: l.description,
        qty: l.qty,
        unitPriceCents: l.unitPriceCents,
        costPriceCents: l.costPriceCents,
        inventoryItemId: l.inventoryItemId,
        sortOrder: l.sortOrder,
      })));
    }
    await tx.update(quotations).set({ status: "converted", updatedAt: new Date() }).where(eq(quotations.id, quote.id));
    return inv;
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "invoice.created_from_quote", entityType: "invoice", entityId: invoice.id, metadata: { number: invoice.number }, ipAddress: req.ip ?? null });
  res.status(201).json({ invoice });
});

quotesRouter.get("/:id/pdf", requirePermission("quote:read"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const quote = await quoteInOrg(String(req.params.id), orgId);
  const detailed = await withLines(quote);
  const [orgRows, custRows] = await Promise.all([
    getDb().select().from(organisations).where(eq(organisations.id, orgId)).limit(1),
    getDb().select().from(customers).where(eq(customers.id, quote.customerId)).limit(1),
  ]);
  const org = orgRows[0];
  const customer = custRows[0];
  const buffer = await renderPdf({
    title: "Quotation",
    number: quote.number,
    organisationName: org.name,
    organisationEmail: org.email,
    organisationPhone: org.phone,
    organisationAddress: org.address,
    gstin: org.gstin,
    customerName: customer?.name ?? "Customer",
    customerContact: [customer?.phone, customer?.email].filter(Boolean).join(" · ") || null,
    date: quote.createdAt,
    dueOrValidDate: quote.validUntil,
    lines: detailed.lines,
    subtotalCents: quote.subtotalCents,
    discountCents: quote.discountCents,
    taxRateBps: quote.taxRateBps,
    taxCents: quote.taxCents,
    totalCents: quote.totalCents,
    notes: quote.notes,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${quote.number}.pdf"`);
  res.send(buffer);
});
