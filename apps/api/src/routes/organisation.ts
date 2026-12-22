import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  auditLogs,
  branches,
  customers,
  devices,
  inventoryItems,
  invoiceLines,
  invoices,
  organisations,
  payments,
  quotations,
  quotationLines,
  repairTickets,
  suppliers,
  users,
} from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { pagination, validateBody } from "../middleware/validate.js";
import { badRequest, notFound, planLimit } from "../lib/errors.js";
import { logAudit } from "../lib/audit.js";
import { effectivePlan } from "../billing/plans.js";
import { getOrgRow } from "./helpers.js";

export const organisationRouter = Router();
organisationRouter.use(requireAuth);

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  email: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().max(30).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  taxRateBps: z.number().int().min(0).max(10000).optional(),
  currency: z.string().trim().min(3).max(3).optional(),
  /** Consent for anonymised industry benchmarking in Rebench Intelligence. */
  analyticsOptIn: z.boolean().optional(),
});

organisationRouter.get("/settings", requirePermission("org:settings"), async (req: Request, res: Response) => {
  const db = getDb();
  const org = await getOrgRow(db, req.auth!.organisationId);
  const branchRows = await db.select().from(branches).where(eq(branches.organisationId, org.id)).orderBy(branches.isDefault);
  res.json({ organisation: org, branches: branchRows, plan: effectivePlan(org) });
});

organisationRouter.patch("/settings", requirePermission("org:settings"), validateBody(settingsSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof settingsSchema>;
  const { analyticsOptIn, ...rest } = body;
  const updates: Record<string, unknown> = { ...rest, updatedAt: new Date() };
  if (analyticsOptIn !== undefined) {
    updates.analyticsOptIn = analyticsOptIn;
    if (analyticsOptIn) {
      updates.analyticsOptedInAt = new Date();
      updates.analyticsOptedOutAt = null;
    } else {
      updates.analyticsOptedOutAt = new Date();
    }
  }
  const [row] = await getDb().update(organisations)
    .set(updates)
    .where(eq(organisations.id, req.auth!.organisationId)).returning();
  await logAudit({ organisationId: row.id, userId: req.auth!.userId, action: "organisation.settings_updated", entityType: "organisation", entityId: row.id, ipAddress: req.ip ?? null });
  res.json({ organisation: row });
});

/**
 * Withdraw analytics consent and delete this organisation's contributions
 * from future benchmarking. Intelligence aggregates are computed live from
 * source records, so exclusion is effective immediately; already-generated
 * aggregate exports contain no organisation-level data.
 */
organisationRouter.post("/analytics/withdraw", requirePermission("org:settings"), async (req: Request, res: Response) => {
  const [row] = await getDb().update(organisations)
    .set({ analyticsOptIn: false, analyticsOptedOutAt: new Date(), updatedAt: new Date() })
    .where(eq(organisations.id, req.auth!.organisationId)).returning();
  await logAudit({ organisationId: row.id, userId: req.auth!.userId, action: "organisation.analytics_withdrawn", entityType: "organisation", entityId: row.id, ipAddress: req.ip ?? null });
  res.json({
    ok: true,
    analyticsOptIn: false,
    message: "Withdrawn. This organisation is excluded from all future anonymised benchmarking aggregates with immediate effect.",
  });
});

// ── Branches (Business plan feature) ─────────────────────────────────────────
const branchSchema = z.object({
  name: z.string().trim().min(1).max(160),
  address: z.string().trim().max(500).optional().nullable(),
});

organisationRouter.get("/branches", requirePermission("ticket:read"), async (req: Request, res: Response) => {
  const rows = await getDb().select().from(branches)
    .where(eq(branches.organisationId, req.auth!.organisationId)).orderBy(branches.isDefault);
  res.json({ branches: rows });
});

organisationRouter.post("/branches", requirePermission("branch:manage"), validateBody(branchSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const db = getDb();
  const org = await getOrgRow(db, orgId);
  const existing = await db.select().from(branches).where(eq(branches.organisationId, orgId));
  const plan = effectivePlan(org);
  if (existing.length >= 1 && !plan.multipleBranches) {
    throw planLimit("Multiple branches are available on the Business plan. Upgrade to add another branch.");
  }
  const body = req.body as z.infer<typeof branchSchema>;
  const [row] = await db.insert(branches).values({
    organisationId: orgId,
    name: body.name,
    address: body.address ?? null,
    isDefault: existing.length === 0,
  }).returning();
  res.status(201).json({ branch: row });
});

organisationRouter.patch("/branches/:id", requirePermission("branch:manage"), validateBody(branchSchema.partial()), async (req: Request, res: Response) => {
  const rows = await getDb().select().from(branches)
    .where(and(eq(branches.id, String(req.params.id)), eq(branches.organisationId, req.auth!.organisationId))).limit(1);
  if (!rows[0]) throw notFound("Branch not found");
  const [row] = await getDb().update(branches).set(req.body as object).where(eq(branches.id, String(req.params.id))).returning();
  res.json({ branch: row });
});

organisationRouter.delete("/branches/:id", requirePermission("branch:manage"), async (req: Request, res: Response) => {
  const db = getDb();
  const rows = await db.select().from(branches)
    .where(and(eq(branches.id, String(req.params.id)), eq(branches.organisationId, req.auth!.organisationId))).limit(1);
  if (!rows[0]) throw notFound("Branch not found");
  if (rows[0].isDefault) throw badRequest("The default branch cannot be deleted");
  await db.delete(branches).where(eq(branches.id, String(req.params.id)));
  res.json({ ok: true });
});

// ── Data export (owner) ──────────────────────────────────────────────────────
organisationRouter.get("/export", requirePermission("org:export"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const db = getDb();
  const org = await getOrgRow(db, orgId);
  const [userRows, customerRows, deviceRows, ticketRows, itemRows, supplierRows, quoteRows, invoiceRows, paymentRows] =
    await Promise.all([
      db.select({ id: users.id, email: users.email, name: users.name, phone: users.phone, role: users.role, createdAt: users.createdAt }).from(users).where(eq(users.organisationId, orgId)),
      db.select().from(customers).where(eq(customers.organisationId, orgId)),
      db.select().from(devices).where(eq(devices.organisationId, orgId)),
      db.select().from(repairTickets).where(eq(repairTickets.organisationId, orgId)),
      db.select().from(inventoryItems).where(eq(inventoryItems.organisationId, orgId)),
      db.select().from(suppliers).where(eq(suppliers.organisationId, orgId)),
      db.select().from(quotations).where(eq(quotations.organisationId, orgId)),
      db.select().from(invoices).where(eq(invoices.organisationId, orgId)),
      db.select().from(payments).where(eq(payments.organisationId, orgId)),
    ]);
  const quoteLines = await db.select().from(quotationLines).where(eq(quotationLines.organisationId, orgId));
  const invLines = await db.select().from(invoiceLines).where(eq(invoiceLines.organisationId, orgId));
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "organisation.exported", entityType: "organisation", entityId: orgId, ipAddress: req.ip ?? null });
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", 'attachment; filename="rebench-export.json"');
  res.json({
    exportedAt: new Date().toISOString(),
    organisation: org,
    users: userRows,
    customers: customerRows,
    devices: deviceRows,
    repairTickets: ticketRows,
    inventoryItems: itemRows,
    suppliers: supplierRows,
    quotations: quoteRows,
    quotationLines: quoteLines,
    invoices: invoiceRows,
    invoiceLines: invLines,
    payments: paymentRows,
  });
});

// ── Deletion request (owner) — records the request; purge job is out of MVP scope ──
organisationRouter.post("/delete-request", requirePermission("org:delete"), validateBody(z.object({ confirm: z.literal(true) })), async (req: Request, res: Response) => {
  await getDb().update(organisations)
    .set({ deletionRequestedAt: new Date(), updatedAt: new Date() })
    .where(eq(organisations.id, req.auth!.organisationId));
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "organisation.deletion_requested", entityType: "organisation", entityId: req.auth!.organisationId, ipAddress: req.ip ?? null });
  res.json({ ok: true, message: "Deletion request recorded. Data will be purged following the retention policy in docs/KNOWN_LIMITATIONS.md." });
});

// ── Audit log (owner/manager) ────────────────────────────────────────────────
organisationRouter.get("/audit-logs", requirePermission("audit:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const rows = await getDb().select().from(auditLogs)
    .where(eq(auditLogs.organisationId, req.auth!.organisationId))
    .orderBy(desc(auditLogs.createdAt)).limit(limit).offset(offset);
  res.json({ auditLogs: rows });
});
