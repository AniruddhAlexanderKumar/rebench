import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  customers,
  devices,
  invoices,
  invoiceLines,
  organisations,
  quotations,
  repairTickets,
} from "../db/schema.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { hashToken } from "../lib/tokens.js";
import { renderPdf } from "../lib/pdf.js";
import { notifyCustomer } from "../lib/notify.js";
import { logAudit } from "../lib/audit.js";
import { validateBody } from "../middleware/validate.js";

/**
 * Customer-facing repair tracking.
 * Access is via a secret, expiring, revocable bearer token created by staff.
 * Responses are sanitised: no internal notes, no internal labour costs,
 * no other customers' data.
 */
export const publicRouter = Router();

async function ticketByToken(token: string) {
  const rows = await getDb()
    .select()
    .from(repairTickets)
    .where(eq(repairTickets.trackingTokenHash, hashToken(token)))
    .limit(1);
  const ticket = rows[0];
  if (
    !ticket ||
    ticket.deletedAt ||
    ticket.trackingRevokedAt ||
    !ticket.trackingExpiresAt ||
    ticket.trackingExpiresAt.getTime() < Date.now()
  ) {
    // Generic 404: never reveal whether a token exists.
    throw notFound("Tracking link not found or expired");
  }
  return ticket;
}

async function sanitisedView(ticket: typeof repairTickets.$inferSelect) {
  const db = getDb();
  const [orgRows, custRows, devRows, quoteRows, invRows] = await Promise.all([
    db.select().from(organisations).where(eq(organisations.id, ticket.organisationId)).limit(1),
    db.select().from(customers).where(eq(customers.id, ticket.customerId)).limit(1),
    db.select().from(devices).where(eq(devices.id, ticket.deviceId)).limit(1),
    db
      .select()
      .from(quotations)
      .where(
        and(
          eq(quotations.ticketId, ticket.id),
          eq(quotations.organisationId, ticket.organisationId),
          sql`${quotations.status} IN ('approved', 'converted', 'sent')`,
        ),
      )
      .orderBy(desc(quotations.createdAt))
      .limit(5),
    db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.ticketId, ticket.id),
          eq(invoices.organisationId, ticket.organisationId),
          isNull(invoices.deletedAt),
          sql`${invoices.status} <> 'void'`,
        ),
      )
      .orderBy(desc(invoices.createdAt))
      .limit(5),
  ]);
  const org = orgRows[0];
  const device = devRows[0];
  return {
    organisation: org ? { name: org.name, phone: org.phone, email: org.email } : null,
    ticket: {
      number: ticket.number,
      status: ticket.status,
      reportedProblem: ticket.reportedProblem,
      estimatedCompletionAt: ticket.estimatedCompletionAt,
      createdAt: ticket.createdAt,
      completedAt: ticket.completedAt,
      warrantyExpiresAt: ticket.warrantyExpiresAt,
      warrantyMonths: ticket.warrantyMonths,
      device: device
        ? { type: device.type, manufacturer: device.manufacturer, model: device.model }
        : null,
    },
    customerName: custRows[0]?.name ?? null,
    quotations: quoteRows.map((q) => ({
      id: q.id,
      number: q.number,
      status: q.status,
      totalCents: q.totalCents,
      validUntil: q.validUntil,
      approvedAt: q.approvedAt,
    })),
    invoices: invRows.map((i) => ({
      id: i.id,
      number: i.number,
      status: i.status,
      totalCents: i.totalCents,
      amountPaidCents: i.amountPaidCents,
      balanceCents: Math.max(0, i.totalCents - i.amountPaidCents),
      issuedAt: i.issuedAt,
    })),
  };
}

publicRouter.get("/tickets/:token", async (req: Request, res: Response) => {
  const ticket = await ticketByToken(String(req.params.token));
  res.json(await sanitisedView(ticket));
});

publicRouter.post(
  "/tickets/:token/quotations/:quoteId/approve",
  validateBody(z.object({ approvedByName: z.string().trim().min(1).max(160) })),
  async (req: Request, res: Response) => {
    const ticket = await ticketByToken(String(req.params.token));
    const db = getDb();
    const rows = await db.select().from(quotations)
      .where(and(eq(quotations.id, String(req.params.quoteId)), eq(quotations.ticketId, ticket.id), eq(quotations.organisationId, ticket.organisationId))).limit(1);
    const quote = rows[0];
    if (!quote) throw notFound("Quotation not found for this repair");
    if (quote.status === "sent" && quote.validUntil && quote.validUntil.getTime() < Date.now()) {
      await db.update(quotations).set({ status: "expired", updatedAt: new Date() }).where(eq(quotations.id, quote.id));
      throw conflict("This quotation has expired");
    }
    if (quote.status !== "sent") throw conflict(`Quotation in status "${quote.status}" cannot be approved`);
    const [row] = await db.update(quotations).set({
      status: "approved",
      approvedAt: new Date(),
      approvedMethod: "customer_portal",
      approvedByName: (req.body as { approvedByName: string }).approvedByName,
      updatedAt: new Date(),
    }).where(eq(quotations.id, quote.id)).returning();
    const [customer] = await db.select().from(customers).where(eq(customers.id, ticket.customerId)).limit(1);
    await notifyCustomer({
      organisationId: ticket.organisationId,
      ticketId: ticket.id,
      type: "quotation_approved",
      recipient: customer?.email,
      subject: `Quotation ${quote.number} approved by customer`,
      body: `Quotation ${quote.number} for repair ${ticket.number} was approved by ${customer?.name ?? "the customer"} via the tracking page.`,
    });
    await logAudit({ organisationId: ticket.organisationId, action: "quote.approved_public", entityType: "quotation", entityId: quote.id, metadata: { tokenTicket: ticket.number } });
    res.json({ quotation: { id: row.id, number: row.number, status: row.status, totalCents: row.totalCents } });
  },
);

publicRouter.post(
  "/tickets/:token/quotations/:quoteId/reject",
  validateBody(z.object({ reason: z.string().trim().max(1000).optional() })),
  async (req: Request, res: Response) => {
    const ticket = await ticketByToken(String(req.params.token));
    const db = getDb();
    const rows = await db.select().from(quotations)
      .where(and(eq(quotations.id, String(req.params.quoteId)), eq(quotations.ticketId, ticket.id), eq(quotations.organisationId, ticket.organisationId))).limit(1);
    const quote = rows[0];
    if (!quote) throw notFound("Quotation not found for this repair");
    if (quote.status !== "sent") throw conflict(`Quotation in status "${quote.status}" cannot be rejected`);
    const [row] = await db.update(quotations).set({
      status: "rejected",
      rejectedAt: new Date(),
      rejectionReason: (req.body as { reason?: string }).reason ?? null,
      updatedAt: new Date(),
    }).where(eq(quotations.id, quote.id)).returning();
    res.json({ quotation: { id: row.id, number: row.number, status: row.status } });
  },
);

publicRouter.get("/tickets/:token/invoices/:invoiceId/pdf", async (req: Request, res: Response) => {
  const ticket = await ticketByToken(String(req.params.token));
  const db = getDb();
  const rows = await db.select().from(invoices)
    .where(and(eq(invoices.id, String(req.params.invoiceId)), eq(invoices.ticketId, ticket.id), eq(invoices.organisationId, ticket.organisationId), isNull(invoices.deletedAt))).limit(1);
  const invoice = rows[0];
  if (!invoice) throw notFound("Invoice not found for this repair");
  const [orgRows, custRows, lines] = await Promise.all([
    db.select().from(organisations).where(eq(organisations.id, ticket.organisationId)).limit(1),
    db.select().from(customers).where(eq(customers.id, ticket.customerId)).limit(1),
    db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, invoice.id)),
  ]);
  const org = orgRows[0];
  const customer = custRows[0];
  if (!org) throw badRequest("Organisation not found");
  const buffer = await renderPdf({
    title: "Invoice",
    number: invoice.number,
    organisationName: org.name,
    organisationEmail: org.email,
    organisationPhone: org.phone,
    organisationAddress: org.address,
    gstin: org.gstin,
    customerName: customer?.name ?? "Customer",
    date: invoice.issuedAt ?? invoice.createdAt,
    dueOrValidDate: invoice.dueAt,
    lines,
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
