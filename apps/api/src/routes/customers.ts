import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, desc, eq, ilike, isNull, or } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  customers,
  devices,
  invoices,
  payments,
  quotations,
  repairTickets,
} from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { pagination, validateBody } from "../middleware/validate.js";
import { notFound } from "../lib/errors.js";
import { logAudit } from "../lib/audit.js";

const customerSchema = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(30).optional().nullable(),
  email: z.string().trim().email().max(254).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});
const customerUpdateSchema = customerSchema.partial();

const deviceSchema = z.object({
  customerId: z.string().uuid().optional(),
  type: z.string().trim().min(1).max(60),
  manufacturer: z.string().trim().max(80).optional().nullable(),
  model: z.string().trim().max(120).optional().nullable(),
  serialNumber: z.string().trim().max(120).optional().nullable(),
  conditionNotes: z.string().trim().max(2000).optional().nullable(),
});

export const customersRouter = Router();
customersRouter.use(requireAuth);

async function customerInOrg(customerId: string, orgId: string) {
  const rows = await getDb()
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.organisationId, orgId), isNull(customers.deletedAt)))
    .limit(1);
  if (!rows[0]) throw notFound("Customer not found");
  return rows[0];
}

customersRouter.get("/", requirePermission("customer:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const conditions = [eq(customers.organisationId, req.auth!.organisationId), isNull(customers.deletedAt)];
  if (q) {
    conditions.push(
      or(
        ilike(customers.name, `%${q}%`),
        ilike(customers.phone, `%${q}%`),
        ilike(customers.email, `%${q}%`),
      )!,
    );
  }
  const rows = await getDb()
    .select()
    .from(customers)
    .where(and(...conditions))
    .orderBy(desc(customers.createdAt))
    .limit(limit)
    .offset(offset);
  res.json({ customers: rows });
});

customersRouter.post("/", requirePermission("customer:create"), validateBody(customerSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof customerSchema>;
  const [row] = await getDb()
    .insert(customers)
    .values({
      organisationId: req.auth!.organisationId,
      name: body.name,
      phone: body.phone ?? null,
      email: body.email ?? null,
      address: body.address ?? null,
      gstin: body.gstin ?? null,
      notes: body.notes ?? null,
      createdById: req.auth!.userId,
    })
    .returning();
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "customer.created", entityType: "customer", entityId: row.id, ipAddress: req.ip ?? null });
  res.status(201).json({ customer: row });
});

customersRouter.get("/:id", requirePermission("customer:read"), async (req: Request, res: Response) => {
  const customer = await customerInOrg(String(req.params.id), req.auth!.organisationId);
  res.json({ customer });
});

customersRouter.patch("/:id", requirePermission("customer:update"), validateBody(customerUpdateSchema), async (req: Request, res: Response) => {
  await customerInOrg(String(req.params.id), req.auth!.organisationId);
  const body = req.body as z.infer<typeof customerUpdateSchema>;
  const [row] = await getDb()
    .update(customers)
    .set({ ...body, updatedAt: new Date() })
    .where(eq(customers.id, String(req.params.id)))
    .returning();
  res.json({ customer: row });
});

customersRouter.delete("/:id", requirePermission("customer:delete"), async (req: Request, res: Response) => {
  await customerInOrg(String(req.params.id), req.auth!.organisationId);
  await getDb().update(customers).set({ deletedAt: new Date() }).where(eq(customers.id, String(req.params.id)));
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "customer.deleted", entityType: "customer", entityId: String(req.params.id), ipAddress: req.ip ?? null });
  res.json({ ok: true });
});

// Full customer profile: history, devices, quotes, invoices, balance, warranties.
customersRouter.get("/:id/profile", requirePermission("customer:read"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const customer = await customerInOrg(String(req.params.id), orgId);
  const db = getDb();
  const [deviceRows, ticketRows, quoteRows, invoiceRows] = await Promise.all([
    db.select().from(devices).where(and(eq(devices.organisationId, orgId), eq(devices.customerId, customer.id), isNull(devices.deletedAt))).orderBy(desc(devices.createdAt)),
    db.select().from(repairTickets).where(and(eq(repairTickets.organisationId, orgId), eq(repairTickets.customerId, customer.id), isNull(repairTickets.deletedAt))).orderBy(desc(repairTickets.createdAt)),
    db.select().from(quotations).where(and(eq(quotations.organisationId, orgId), eq(quotations.customerId, customer.id))).orderBy(desc(quotations.createdAt)),
    db.select().from(invoices).where(and(eq(invoices.organisationId, orgId), eq(invoices.customerId, customer.id), isNull(invoices.deletedAt))).orderBy(desc(invoices.createdAt)),
  ]);
  const outstandingCents = invoiceRows
    .filter((i) => ["issued", "partially_paid", "overdue"].includes(i.status))
    .reduce((sum, i) => sum + Math.max(0, i.totalCents - i.amountPaidCents), 0);
  const now = new Date();
  const warranties = ticketRows
    .filter((t) => t.status === "completed" && t.warrantyExpiresAt)
    .map((t) => ({
      ticketId: t.id,
      ticketNumber: t.number,
      warrantyExpiresAt: t.warrantyExpiresAt,
      active: (t.warrantyExpiresAt as Date).getTime() >= now.getTime(),
    }));
  // Repeat-repair intelligence: devices with multiple completed repairs.
  const completedByDevice = new Map<string, number>();
  for (const t of ticketRows) {
    if (t.status === "completed") completedByDevice.set(t.deviceId, (completedByDevice.get(t.deviceId) ?? 0) + 1);
  }
  const repeatDevices = deviceRows
    .filter((d) => (completedByDevice.get(d.id) ?? 0) > 1)
    .map((d) => ({ device: d, completedRepairs: completedByDevice.get(d.id) }));

  res.json({
    customer,
    devices: deviceRows,
    tickets: ticketRows,
    quotations: quoteRows,
    invoices: invoiceRows,
    outstandingCents,
    warranties,
    repeatDevices,
  });
});

// ── Devices ──────────────────────────────────────────────────────────────────
export const devicesRouter = Router();
devicesRouter.use(requireAuth);

devicesRouter.get("/", requirePermission("device:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const customerId = typeof req.query.customerId === "string" ? req.query.customerId : null;
  const conditions = [eq(devices.organisationId, req.auth!.organisationId), isNull(devices.deletedAt)];
  if (customerId) conditions.push(eq(devices.customerId, customerId));
  if (q) {
    conditions.push(
      or(
        ilike(devices.model, `%${q}%`),
        ilike(devices.manufacturer, `%${q}%`),
        ilike(devices.serialNumber, `%${q}%`),
        ilike(devices.type, `%${q}%`),
      )!,
    );
  }
  const rows = await getDb()
    .select({
      device: devices,
      customer: { id: customers.id, name: customers.name, phone: customers.phone },
    })
    .from(devices)
    .innerJoin(customers, eq(devices.customerId, customers.id))
    .where(and(...conditions))
    .orderBy(desc(devices.createdAt))
    .limit(limit)
    .offset(offset);
  res.json({
    devices: rows.map((r) => ({ ...r.device, customer: r.customer })),
  });
});

devicesRouter.post("/", requirePermission("device:create"), validateBody(deviceSchema.extend({ customerId: z.string().uuid() })), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof deviceSchema> & { customerId: string };
  await customerInOrg(body.customerId, req.auth!.organisationId);
  const [row] = await getDb()
    .insert(devices)
    .values({
      organisationId: req.auth!.organisationId,
      customerId: body.customerId,
      type: body.type,
      manufacturer: body.manufacturer ?? null,
      model: body.model ?? null,
      serialNumber: body.serialNumber ?? null,
      conditionNotes: body.conditionNotes ?? null,
    })
    .returning();
  res.status(201).json({ device: row });
});

devicesRouter.get("/:id", requirePermission("device:read"), async (req: Request, res: Response) => {
  const rows = await getDb()
    .select()
    .from(devices)
    .where(and(eq(devices.id, String(req.params.id)), eq(devices.organisationId, req.auth!.organisationId), isNull(devices.deletedAt)))
    .limit(1);
  if (!rows[0]) throw notFound("Device not found");
  const history = await getDb()
    .select()
    .from(repairTickets)
    .where(and(eq(repairTickets.deviceId, rows[0].id), eq(repairTickets.organisationId, req.auth!.organisationId)))
    .orderBy(desc(repairTickets.createdAt));
  res.json({ device: rows[0], tickets: history });
});

devicesRouter.patch("/:id", requirePermission("device:update"), validateBody(deviceSchema.partial().omit({ customerId: true })), async (req: Request, res: Response) => {
  const rows = await getDb()
    .select()
    .from(devices)
    .where(and(eq(devices.id, String(req.params.id)), eq(devices.organisationId, req.auth!.organisationId)))
    .limit(1);
  if (!rows[0]) throw notFound("Device not found");
  const [row] = await getDb()
    .update(devices)
    .set({ ...(req.body as object), updatedAt: new Date() })
    .where(eq(devices.id, String(req.params.id)))
    .returning();
  res.json({ device: row });
});

// Keep payments import referenced for profile consumers (purchases are invoices/payments).
export { payments };
