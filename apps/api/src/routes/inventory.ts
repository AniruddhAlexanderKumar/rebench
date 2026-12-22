import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, asc, desc, eq, ilike, isNull, lte, or, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { inventoryItems, stockMovements, suppliers } from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { pagination, validateBody } from "../middleware/validate.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { logAudit } from "../lib/audit.js";
import { assertInventoryWithinLimit, getOrgRow } from "./helpers.js";

const itemCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  sku: z.string().trim().max(80).optional().nullable(),
  category: z.string().trim().max(80).optional().nullable(),
  barcode: z.string().trim().max(80).optional().nullable(),
  quantity: z.number().int().min(0).default(0),
  minStock: z.number().int().min(0).default(0),
  costPriceCents: z.number().int().min(0).default(0),
  sellingPriceCents: z.number().int().min(0).default(0),
  supplierId: z.string().uuid().optional().nullable(),
  location: z.string().trim().max(200).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});
const itemUpdateSchema = itemCreateSchema.omit({ quantity: true }).partial();

const supplierSchema = z.object({
  name: z.string().trim().min(1).max(160),
  contactName: z.string().trim().max(120).optional().nullable(),
  email: z.string().trim().email().max(254).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const inventoryRouter = Router();
inventoryRouter.use(requireAuth);

async function itemInOrg(itemId: string, orgId: string, executor = getDb()) {
  const rows = await executor
    .select()
    .from(inventoryItems)
    .where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.organisationId, orgId), isNull(inventoryItems.deletedAt)))
    .limit(1);
  if (!rows[0]) throw notFound("Inventory item not found");
  return rows[0];
}

// ── Items ────────────────────────────────────────────────────────────────────
inventoryRouter.get("/items", requirePermission("inventory:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const orgId = req.auth!.organisationId;
  const conditions = [eq(inventoryItems.organisationId, orgId), isNull(inventoryItems.deletedAt)];
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (q) {
    conditions.push(
      or(
        ilike(inventoryItems.name, `%${q}%`),
        ilike(inventoryItems.sku, `%${q}%`),
        ilike(inventoryItems.barcode, `%${q}%`),
        ilike(inventoryItems.category, `%${q}%`),
      )!,
    );
  }
  if (req.query.category) conditions.push(eq(inventoryItems.category, String(req.query.category)));
  if (req.query.lowStock === "1") conditions.push(sql`${inventoryItems.quantity} <= ${inventoryItems.minStock}`);
  const rows = await getDb()
    .select()
    .from(inventoryItems)
    .where(and(...conditions))
    .orderBy(asc(inventoryItems.name))
    .limit(limit)
    .offset(offset);
  res.json({
    items: rows.map((r) => ({
      ...r,
      lowStock: r.quantity <= r.minStock,
      suggestedReorderQty: r.quantity <= r.minStock ? Math.max(0, r.minStock * 2 - r.quantity) : 0,
    })),
  });
});

inventoryRouter.post("/items", requirePermission("inventory:create"), validateBody(itemCreateSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as z.infer<typeof itemCreateSchema>;
  const db = getDb();
  const item = await db.transaction(async (tx) => {
    const org = await getOrgRow(tx, orgId);
    await assertInventoryWithinLimit(org);
    if (body.supplierId) {
      const sup = await tx
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.id, body.supplierId), eq(suppliers.organisationId, orgId)))
        .limit(1);
      if (!sup[0]) throw badRequest("Supplier does not belong to this organisation");
    }
    if (body.sku) {
      const dup = await tx.select({ id: inventoryItems.id }).from(inventoryItems)
        .where(and(eq(inventoryItems.organisationId, orgId), eq(inventoryItems.sku, body.sku), isNull(inventoryItems.deletedAt))).limit(1);
      if (dup[0]) throw conflict(`SKU "${body.sku}" already exists in your inventory`);
    }
    if (body.barcode) {
      const dup = await tx.select({ id: inventoryItems.id }).from(inventoryItems)
        .where(and(eq(inventoryItems.organisationId, orgId), eq(inventoryItems.barcode, body.barcode), isNull(inventoryItems.deletedAt))).limit(1);
      if (dup[0]) throw conflict(`Barcode "${body.barcode}" already exists in your inventory`);
    }
    const [row] = await tx
      .insert(inventoryItems)
      .values({
        organisationId: orgId,
        name: body.name,
        sku: body.sku ?? null,
        category: body.category ?? null,
        barcode: body.barcode ?? null,
        quantity: body.quantity,
        minStock: body.minStock,
        costPriceCents: body.costPriceCents,
        sellingPriceCents: body.sellingPriceCents,
        supplierId: body.supplierId ?? null,
        location: body.location ?? null,
        notes: body.notes ?? null,
      })
      .returning();
    if (body.quantity > 0) {
      await tx.insert(stockMovements).values({
        organisationId: orgId,
        inventoryItemId: row.id,
        type: "opening_stock",
        quantityDelta: body.quantity,
        balanceAfter: body.quantity,
        reason: "Opening stock",
        performedById: req.auth!.userId,
      });
    }
    return row;
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "inventory.created", entityType: "inventory_item", entityId: item.id, ipAddress: req.ip ?? null });
  res.status(201).json({ item });
});

inventoryRouter.get("/items/:id", requirePermission("inventory:read"), async (req: Request, res: Response) => {
  const item = await itemInOrg(String(req.params.id), req.auth!.organisationId);
  const movements = await getDb()
    .select()
    .from(stockMovements)
    .where(and(eq(stockMovements.inventoryItemId, item.id), eq(stockMovements.organisationId, req.auth!.organisationId)))
    .orderBy(desc(stockMovements.createdAt))
    .limit(100);
  res.json({ item: { ...item, lowStock: item.quantity <= item.minStock }, movements });
});

inventoryRouter.patch("/items/:id", requirePermission("inventory:update"), validateBody(itemUpdateSchema), async (req: Request, res: Response) => {
  const item = await itemInOrg(String(req.params.id), req.auth!.organisationId);
  const body = req.body as z.infer<typeof itemUpdateSchema>;
  const [row] = await getDb()
    .update(inventoryItems)
    .set({ ...body, updatedAt: new Date() })
    .where(eq(inventoryItems.id, item.id))
    .returning();
  res.json({ item: row });
});

inventoryRouter.delete("/items/:id", requirePermission("inventory:update"), async (req: Request, res: Response) => {
  const item = await itemInOrg(String(req.params.id), req.auth!.organisationId);
  await getDb().update(inventoryItems).set({ deletedAt: new Date() }).where(eq(inventoryItems.id, item.id));
  res.json({ ok: true });
});

// Stock adjustment: delta may be negative but never below zero stock.
const adjustmentSchema = z.object({
  delta: z.number().int().refine((v) => v !== 0, "delta must not be zero"),
  reason: z.string().trim().min(1).max(500),
});
inventoryRouter.post("/items/:id/adjustments", requirePermission("inventory:adjust"), validateBody(adjustmentSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const { delta, reason } = req.body as z.infer<typeof adjustmentSchema>;
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(inventoryItems)
      .where(and(eq(inventoryItems.id, String(req.params.id)), eq(inventoryItems.organisationId, orgId), isNull(inventoryItems.deletedAt)))
      .for("update")
      .limit(1);
    const item = rows[0];
    if (!item) throw notFound("Inventory item not found");
    const newQty = item.quantity + delta;
    if (newQty < 0) throw conflict(`Adjustment would take stock of "${item.name}" below zero (have ${item.quantity}, delta ${delta})`);
    await tx.update(inventoryItems).set({ quantity: newQty, updatedAt: new Date() }).where(eq(inventoryItems.id, item.id));
    const [movement] = await tx
      .insert(stockMovements)
      .values({
        organisationId: orgId,
        inventoryItemId: item.id,
        type: "adjustment",
        quantityDelta: delta,
        balanceAfter: newQty,
        reason,
        performedById: req.auth!.userId,
      })
      .returning();
    return { item: { ...item, quantity: newQty }, movement };
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "inventory.adjusted", entityType: "inventory_item", entityId: result.item.id, metadata: { delta, reason }, ipAddress: req.ip ?? null });
  res.json(result);
});

// Low-stock list (smart stock alerts)
inventoryRouter.get("/low-stock", requirePermission("inventory:read"), async (req: Request, res: Response) => {
  const rows = await getDb()
    .select()
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.organisationId, req.auth!.organisationId),
        isNull(inventoryItems.deletedAt),
        lte(inventoryItems.quantity, inventoryItems.minStock),
      ),
    )
    .orderBy(asc(inventoryItems.name));
  res.json({
    items: rows.map((r) => ({ ...r, suggestedReorderQty: Math.max(0, r.minStock * 2 - r.quantity) })),
  });
});

// ── Suppliers ────────────────────────────────────────────────────────────────
inventoryRouter.get("/suppliers", requirePermission("inventory:read"), async (req: Request, res: Response) => {
  const rows = await getDb()
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.organisationId, req.auth!.organisationId), isNull(suppliers.deletedAt)))
    .orderBy(asc(suppliers.name));
  res.json({ suppliers: rows });
});

inventoryRouter.post("/suppliers", requirePermission("supplier:manage"), validateBody(supplierSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof supplierSchema>;
  const [row] = await getDb()
    .insert(suppliers)
    .values({ organisationId: req.auth!.organisationId, ...body })
    .returning();
  res.status(201).json({ supplier: row });
});

inventoryRouter.patch("/suppliers/:id", requirePermission("supplier:manage"), validateBody(supplierSchema.partial()), async (req: Request, res: Response) => {
  const rows = await getDb().select().from(suppliers)
    .where(and(eq(suppliers.id, String(req.params.id)), eq(suppliers.organisationId, req.auth!.organisationId))).limit(1);
  if (!rows[0]) throw notFound("Supplier not found");
  const [row] = await getDb().update(suppliers).set({ ...(req.body as object), updatedAt: new Date() }).where(eq(suppliers.id, String(req.params.id))).returning();
  res.json({ supplier: row });
});

inventoryRouter.delete("/suppliers/:id", requirePermission("supplier:manage"), async (req: Request, res: Response) => {
  const rows = await getDb().select().from(suppliers)
    .where(and(eq(suppliers.id, String(req.params.id)), eq(suppliers.organisationId, req.auth!.organisationId))).limit(1);
  if (!rows[0]) throw notFound("Supplier not found");
  await getDb().update(suppliers).set({ deletedAt: new Date() }).where(eq(suppliers.id, String(req.params.id)));
  res.json({ ok: true });
});
