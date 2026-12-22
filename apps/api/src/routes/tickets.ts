import { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { and, count, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import {
  ALLOWED_TRANSITIONS,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type TicketStatus,
} from "@rebench/shared";
import { getDb } from "../db/client.js";
import {
  customers,
  devices,
  inventoryItems,
  invoices,
  quotations,
  repairTickets,
  stockMovements,
  ticketNotes,
  ticketParts,
  ticketPhotos,
  ticketStatusHistory,
  users,
} from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { pagination, validateBody } from "../middleware/validate.js";
import { ApiError, badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { addDays, addMonths, generateToken, hashToken } from "../lib/tokens.js";
import { logAudit } from "../lib/audit.js";
import { notifyCustomer } from "../lib/notify.js";
import { readFile, saveFile } from "../lib/storage.js";
import { assertTicketWithinLimit, getOrgRow, monthStart, nextDocumentNumber } from "./helpers.js";

const createTicketSchema = z.object({
  customerId: z.string().uuid().optional(),
  deviceId: z.string().uuid().optional(),
  newCustomer: z
    .object({
      name: z.string().trim().min(1).max(160),
      phone: z.string().trim().max(30).optional().nullable(),
      email: z.string().trim().email().max(254).optional().nullable(),
    })
    .optional(),
  newDevice: z
    .object({
      type: z.string().trim().min(1).max(60),
      manufacturer: z.string().trim().max(80).optional().nullable(),
      model: z.string().trim().max(120).optional().nullable(),
      serialNumber: z.string().trim().max(120).optional().nullable(),
      conditionNotes: z.string().trim().max(2000).optional().nullable(),
    })
    .optional(),
  branchId: z.string().uuid().optional().nullable(),
  reportedProblem: z.string().trim().min(1).max(3000),
  conditionNotes: z.string().trim().max(3000).optional().nullable(),
  priority: z.enum(TICKET_PRIORITIES).default("normal"),
  assignedTechnicianId: z.string().uuid().optional().nullable(),
  estimatedCostCents: z.number().int().min(0).optional().nullable(),
  estimatedCompletionAt: z.string().datetime().optional().nullable(),
  warrantyMonths: z.number().int().min(0).max(60).default(3),
});

const updateTicketSchema = z.object({
  reportedProblem: z.string().trim().min(1).max(3000).optional(),
  conditionNotes: z.string().trim().max(3000).optional().nullable(),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  assignedTechnicianId: z.string().uuid().optional().nullable(),
  estimatedCostCents: z.number().int().min(0).optional().nullable(),
  estimatedCompletionAt: z.string().datetime().optional().nullable(),
  internalLabourCostCents: z.number().int().min(0).optional(),
  warrantyMonths: z.number().int().min(0).max(60).optional(),
  branchId: z.string().uuid().optional().nullable(),
});

const statusSchema = z.object({
  status: z.enum(TICKET_STATUSES),
  notes: z.string().trim().max(2000).optional(),
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) cb(null, true);
    else cb(new ApiError(400, "invalid_file_type", "Only JPEG, PNG or WebP photos are accepted"));
  },
});

export const ticketsRouter = Router();
ticketsRouter.use(requireAuth);

async function ticketInOrg(ticketId: string, orgId: string, executor = getDb()) {
  const rows = await executor
    .select()
    .from(repairTickets)
    .where(
      and(
        eq(repairTickets.id, ticketId),
        eq(repairTickets.organisationId, orgId),
        isNull(repairTickets.deletedAt),
      ),
    )
    .limit(1);
  if (!rows[0]) throw notFound("Repair ticket not found");
  return rows[0];
}

async function warrantyRepeatForDevice(deviceId: string, orgId: string, excludeTicketId?: string) {
  const rows = await getDb()
    .select()
    .from(repairTickets)
    .where(
      and(
        eq(repairTickets.deviceId, deviceId),
        eq(repairTickets.organisationId, orgId),
        eq(repairTickets.status, "completed"),
        isNull(repairTickets.deletedAt),
      ),
    )
    .orderBy(desc(repairTickets.completedAt));
  const now = new Date();
  const active = rows.find(
    (t) =>
      t.id !== excludeTicketId &&
      t.warrantyExpiresAt &&
      t.warrantyExpiresAt.getTime() >= now.getTime(),
  );
  return active ?? null;
}

// ── List ─────────────────────────────────────────────────────────────────────
ticketsRouter.get("/", requirePermission("ticket:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const orgId = req.auth!.organisationId;
  const conditions = [eq(repairTickets.organisationId, orgId), isNull(repairTickets.deletedAt)];
  const status = typeof req.query.status === "string" ? req.query.status : null;
  if (status && (TICKET_STATUSES as readonly string[]).includes(status)) {
    conditions.push(eq(repairTickets.status, status as TicketStatus));
  }
  if (req.query.technicianId) conditions.push(eq(repairTickets.assignedTechnicianId, String(req.query.technicianId)));
  if (req.query.priority) conditions.push(eq(repairTickets.priority, String(req.query.priority) as never));
  if (req.query.customerId) conditions.push(eq(repairTickets.customerId, String(req.query.customerId)));
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (q) {
    conditions.push(
      or(
        ilike(repairTickets.number, `%${q}%`),
        ilike(repairTickets.reportedProblem, `%${q}%`),
        ilike(customers.name, `%${q}%`),
      )!,
    );
  }
  const rows = await getDb()
    .select({
      ticket: repairTickets,
      customer: { id: customers.id, name: customers.name, phone: customers.phone, email: customers.email },
      device: { id: devices.id, type: devices.type, manufacturer: devices.manufacturer, model: devices.model, serialNumber: devices.serialNumber },
      technician: { id: users.id, name: users.name },
    })
    .from(repairTickets)
    .innerJoin(customers, eq(repairTickets.customerId, customers.id))
    .innerJoin(devices, eq(repairTickets.deviceId, devices.id))
    .leftJoin(users, eq(repairTickets.assignedTechnicianId, users.id))
    .where(and(...conditions))
    .orderBy(desc(repairTickets.createdAt))
    .limit(limit)
    .offset(offset);
  res.json({
    tickets: rows.map((r) => ({ ...r.ticket, customer: r.customer, device: r.device, technician: r.technician })),
  });
});

// ── Create ───────────────────────────────────────────────────────────────────
ticketsRouter.post("/", requirePermission("ticket:create"), validateBody(createTicketSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as z.infer<typeof createTicketSchema>;
  const db = getDb();

  if (!body.customerId && !body.newCustomer) throw badRequest("customerId or newCustomer is required");
  if (!body.deviceId && !body.newDevice) throw badRequest("deviceId or newDevice is required");

  const ticket = await db.transaction(async (tx) => {
    const org = await getOrgRow(tx, orgId);
    const monthRows = await tx
      .select({ value: count() })
      .from(repairTickets)
      .where(
        and(
          eq(repairTickets.organisationId, orgId),
          isNull(repairTickets.deletedAt),
          sql`${repairTickets.createdAt} >= ${monthStart()}`,
        ),
      );
    assertTicketWithinLimit(org, Number(monthRows[0]?.value ?? 0));

    let customerId = body.customerId;
    if (body.newCustomer) {
      const [c] = await tx
        .insert(customers)
        .values({
          organisationId: orgId,
          name: body.newCustomer.name,
          phone: body.newCustomer.phone ?? null,
          email: body.newCustomer.email ?? null,
          createdById: req.auth!.userId,
        })
        .returning();
      customerId = c.id;
    }
    const custRows = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, customerId!), eq(customers.organisationId, orgId), isNull(customers.deletedAt)))
      .limit(1);
    if (!custRows[0]) throw notFound("Customer not found");

    let deviceId = body.deviceId;
    if (body.newDevice) {
      const [d] = await tx
        .insert(devices)
        .values({
          organisationId: orgId,
          customerId: customerId!,
          type: body.newDevice.type,
          manufacturer: body.newDevice.manufacturer ?? null,
          model: body.newDevice.model ?? null,
          serialNumber: body.newDevice.serialNumber ?? null,
          conditionNotes: body.newDevice.conditionNotes ?? null,
        })
        .returning();
      deviceId = d.id;
    }
    const devRows = await tx
      .select()
      .from(devices)
      .where(and(eq(devices.id, deviceId!), eq(devices.organisationId, orgId), isNull(devices.deletedAt)))
      .limit(1);
    if (!devRows[0]) throw notFound("Device not found");
    if (devRows[0].customerId !== customerId) throw badRequest("deviceId does not belong to the selected customer");

    if (body.assignedTechnicianId) {
      const tech = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, body.assignedTechnicianId), eq(users.organisationId, orgId)))
        .limit(1);
      if (!tech[0]) throw badRequest("Assigned technician does not belong to this organisation");
    }

    const number = await nextDocumentNumber(tx, orgId, "ticket");
    const [ticket] = await tx
      .insert(repairTickets)
      .values({
        organisationId: orgId,
        branchId: body.branchId ?? null,
        number,
        customerId: customerId!,
        deviceId: deviceId!,
        status: "received",
        priority: body.priority,
        reportedProblem: body.reportedProblem,
        conditionNotes: body.conditionNotes ?? devRows[0].conditionNotes ?? null,
        assignedTechnicianId: body.assignedTechnicianId ?? null,
        estimatedCostCents: body.estimatedCostCents ?? null,
        estimatedCompletionAt: body.estimatedCompletionAt ? new Date(body.estimatedCompletionAt) : null,
        warrantyMonths: body.warrantyMonths,
        createdById: req.auth!.userId,
      })
      .returning();
    await tx.insert(ticketStatusHistory).values({
      organisationId: orgId,
      ticketId: ticket.id,
      fromStatus: null,
      toStatus: "received",
      changedById: req.auth!.userId,
    });
    return ticket;
  });

  const [customer] = await db.select().from(customers).where(eq(customers.id, ticket.customerId)).limit(1);
  const repeat = await warrantyRepeatForDevice(ticket.deviceId, orgId, ticket.id);
  await notifyCustomer({
    organisationId: orgId,
    ticketId: ticket.id,
    type: "repair_received",
    recipient: customer?.email,
    subject: `We received your repair ${ticket.number}`,
    body: `Hi ${customer?.name ?? "there"},\n\nWe've received your device and created repair ticket ${ticket.number}: "${ticket.reportedProblem}".\nWe'll update you as diagnosis progresses.${ticket.estimatedCompletionAt ? `\nEstimated completion: ${ticket.estimatedCompletionAt.toLocaleDateString("en-IN")}` : ""}\n\n— ${req.auth ? "Your repair shop" : "Rebench"}`,
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "ticket.created", entityType: "repair_ticket", entityId: ticket.id, metadata: { number: ticket.number }, ipAddress: req.ip ?? null });

  res.status(201).json({
    ticket,
    warrantyRepeat: repeat
      ? { previousTicketNumber: repeat.number, warrantyExpiresAt: repeat.warrantyExpiresAt }
      : null,
  });
});

// ── Detail ───────────────────────────────────────────────────────────────────
ticketsRouter.get("/:id", requirePermission("ticket:read"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const ticket = await ticketInOrg(String(req.params.id), orgId);
  const db = getDb();
  const [custRows, devRows, techRows, history, notes, photos, parts, quotes, invs, deviceHistory] =
    await Promise.all([
      db.select().from(customers).where(eq(customers.id, ticket.customerId)).limit(1),
      db.select().from(devices).where(eq(devices.id, ticket.deviceId)).limit(1),
      ticket.assignedTechnicianId
        ? db.select().from(users).where(eq(users.id, ticket.assignedTechnicianId)).limit(1)
        : Promise.resolve([]),
      db.select().from(ticketStatusHistory).where(eq(ticketStatusHistory.ticketId, ticket.id)).orderBy(ticketStatusHistory.createdAt),
      db.select().from(ticketNotes).where(eq(ticketNotes.ticketId, ticket.id)).orderBy(ticketNotes.createdAt),
      db.select().from(ticketPhotos).where(eq(ticketPhotos.ticketId, ticket.id)).orderBy(desc(ticketPhotos.createdAt)),
      db.select().from(ticketParts).where(eq(ticketParts.ticketId, ticket.id)).orderBy(desc(ticketParts.createdAt)),
      db.select().from(quotations).where(and(eq(quotations.ticketId, ticket.id), eq(quotations.organisationId, orgId))).orderBy(desc(quotations.createdAt)),
      db.select().from(invoices).where(and(eq(invoices.ticketId, ticket.id), eq(invoices.organisationId, orgId), isNull(invoices.deletedAt))).orderBy(desc(invoices.createdAt)),
      db.select().from(repairTickets).where(and(eq(repairTickets.deviceId, ticket.deviceId), eq(repairTickets.organisationId, orgId), isNull(repairTickets.deletedAt))).orderBy(desc(repairTickets.createdAt)),
    ]);
  const repeat = await warrantyRepeatForDevice(ticket.deviceId, orgId, ticket.id);
  res.json({
    ticket,
    customer: custRows[0] ?? null,
    device: devRows[0] ?? null,
    technician: techRows[0] ? { id: techRows[0].id, name: techRows[0].name, role: techRows[0].role } : null,
    history,
    notes,
    photos,
    parts,
    quotations: quotes,
    invoices: invs,
    deviceHistory,
    warrantyRepeat: repeat
      ? { previousTicketNumber: repeat.number, warrantyExpiresAt: repeat.warrantyExpiresAt }
      : null,
    hasTrackingToken: Boolean(ticket.trackingTokenHash && !ticket.trackingRevokedAt),
    trackingExpiresAt: ticket.trackingExpiresAt,
  });
});

// ── Update ───────────────────────────────────────────────────────────────────
ticketsRouter.patch("/:id", requirePermission("ticket:update"), validateBody(updateTicketSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  await ticketInOrg(String(req.params.id), orgId);
  const body = req.body as z.infer<typeof updateTicketSchema>;
  if (
    body.internalLabourCostCents !== undefined &&
    !["owner", "manager"].includes(req.auth!.role)
  ) {
    throw forbidden("Only owners and managers can edit internal labour cost");
  }
  if (body.assignedTechnicianId) {
    const tech = await getDb()
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, body.assignedTechnicianId), eq(users.organisationId, orgId)))
      .limit(1);
    if (!tech[0]) throw badRequest("Assigned technician does not belong to this organisation");
  }
  const [row] = await getDb()
    .update(repairTickets)
    .set({
      ...(body.reportedProblem !== undefined ? { reportedProblem: body.reportedProblem } : {}),
      ...(body.conditionNotes !== undefined ? { conditionNotes: body.conditionNotes } : {}),
      ...(body.priority !== undefined ? { priority: body.priority } : {}),
      ...(body.assignedTechnicianId !== undefined ? { assignedTechnicianId: body.assignedTechnicianId } : {}),
      ...(body.estimatedCostCents !== undefined ? { estimatedCostCents: body.estimatedCostCents } : {}),
      ...(body.estimatedCompletionAt !== undefined
        ? { estimatedCompletionAt: body.estimatedCompletionAt ? new Date(body.estimatedCompletionAt) : null }
        : {}),
      ...(body.internalLabourCostCents !== undefined ? { internalLabourCostCents: body.internalLabourCostCents } : {}),
      ...(body.warrantyMonths !== undefined ? { warrantyMonths: body.warrantyMonths } : {}),
      ...(body.branchId !== undefined ? { branchId: body.branchId } : {}),
      updatedAt: new Date(),
    })
    .where(eq(repairTickets.id, String(req.params.id)))
    .returning();
  res.json({ ticket: row });
});

// ── Status transitions (transactional; cancellation returns parts) ──────────
ticketsRouter.post("/:id/status", requirePermission("ticket:status"), validateBody(statusSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const { status: toStatus, notes } = req.body as z.infer<typeof statusSchema>;
  const db = getDb();

  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(repairTickets)
      .where(and(eq(repairTickets.id, String(req.params.id)), eq(repairTickets.organisationId, orgId)))
      .for("update")
      .limit(1);
    const ticket = rows[0];
    if (!ticket || ticket.deletedAt) throw notFound("Repair ticket not found");
    const fromStatus = ticket.status;
    if (fromStatus === toStatus) throw badRequest(`Ticket is already "${toStatus}"`);
    if (!ALLOWED_TRANSITIONS[fromStatus].includes(toStatus)) {
      throw new ApiError(
        409,
        "invalid_transition",
        `Cannot move ticket from "${fromStatus}" to "${toStatus}"`,
      );
    }
    // Role guard-rails on sensitive transitions.
    if (req.auth!.role === "receptionist") {
      const allowed: Array<[TicketStatus, TicketStatus]> = [
        ["received", "awaiting_diagnosis"],
        ["ready_for_collection", "completed"],
      ];
      if (!allowed.some(([f, t]) => f === fromStatus && t === toStatus)) {
        throw forbidden("Receptionists can only move tickets to diagnosis on intake and complete handovers");
      }
    }
    if (toStatus === "cancelled" && !["owner", "manager"].includes(req.auth!.role)) {
      throw forbidden("Only owners and managers can cancel a repair ticket");
    }

    const patch: Partial<typeof repairTickets.$inferInsert> = { status: toStatus, updatedAt: new Date() };
    if (toStatus === "completed") {
      patch.completedAt = new Date();
      patch.warrantyExpiresAt =
        ticket.warrantyMonths > 0 ? addMonths(new Date(), ticket.warrantyMonths) : null;
    }
    if (toStatus === "cancelled") patch.cancelledAt = new Date();

    const [row] = await tx
      .update(repairTickets)
      .set(patch)
      .where(eq(repairTickets.id, ticket.id))
      .returning();

    await tx.insert(ticketStatusHistory).values({
      organisationId: orgId,
      ticketId: ticket.id,
      fromStatus,
      toStatus,
      notes: notes ?? null,
      changedById: req.auth!.userId,
    });

    // Cancellation: return every applied part to stock (transactional).
    if (toStatus === "cancelled") {
      const applied = await tx
        .select()
        .from(ticketParts)
        .where(and(eq(ticketParts.ticketId, ticket.id), eq(ticketParts.status, "applied")))
        .for("update");
      for (const part of applied) {
        const itemRows = await tx
          .select()
          .from(inventoryItems)
          .where(and(eq(inventoryItems.id, part.inventoryItemId), eq(inventoryItems.organisationId, orgId)))
          .for("update")
          .limit(1);
        const item = itemRows[0];
        if (!item) continue;
        const newQty = item.quantity + part.qty;
        await tx
          .update(inventoryItems)
          .set({ quantity: newQty, updatedAt: new Date() })
          .where(eq(inventoryItems.id, item.id));
        await tx.insert(stockMovements).values({
          organisationId: orgId,
          inventoryItemId: item.id,
          ticketId: ticket.id,
          ticketPartId: part.id,
          type: "returned_to_stock",
          quantityDelta: part.qty,
          balanceAfter: newQty,
          reason: "Returned because repair ticket was cancelled",
          idempotencyKey: `cancel-return:${part.id}`,
          performedById: req.auth!.userId,
        });
        await tx
          .update(ticketParts)
          .set({ status: "returned", returnedById: req.auth!.userId, returnedAt: new Date() })
          .where(eq(ticketParts.id, part.id));
      }
    }
    return row;
  });

  const [customer] = await db.select().from(customers).where(eq(customers.id, updated.customerId)).limit(1);
  if (toStatus === "awaiting_parts") {
    await notifyCustomer({
      organisationId: orgId,
      ticketId: updated.id,
      type: "awaiting_components",
      recipient: customer?.email,
      subject: `Update on your repair ${updated.number}`,
      body: `Hi ${customer?.name ?? "there"},\n\nYour repair ${updated.number} is waiting on a component. We'll update you when it arrives and work can continue.`,
    });
  }
  if (toStatus === "ready_for_collection" || toStatus === "completed") {
    await notifyCustomer({
      organisationId: orgId,
      ticketId: updated.id,
      type: toStatus === "completed" ? "repair_completed" : "ready_for_collection",
      recipient: customer?.email,
      subject: `Your repair ${updated.number} is ${toStatus === "completed" ? "complete" : "ready for collection"}`,
      body: `Hi ${customer?.name ?? "there"},\n\nYour repair ${updated.number} is ${toStatus === "completed" ? "complete" : "ready for collection"}.${updated.warrantyExpiresAt ? `\nWarranty coverage until ${updated.warrantyExpiresAt.toLocaleDateString("en-IN")}.` : ""}`,
    });
  }
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "ticket.status_changed", entityType: "repair_ticket", entityId: updated.id, metadata: { toStatus }, ipAddress: req.ip ?? null });
  res.json({ ticket: updated });
});

// ── Internal notes ───────────────────────────────────────────────────────────
ticketsRouter.post("/:id/notes", requirePermission("ticket:notes"), validateBody(z.object({ body: z.string().trim().min(1).max(5000) })), async (req: Request, res: Response) => {
  const ticket = await ticketInOrg(String(req.params.id), req.auth!.organisationId);
  const [row] = await getDb()
    .insert(ticketNotes)
    .values({
      organisationId: req.auth!.organisationId,
      ticketId: ticket.id,
      body: (req.body as { body: string }).body,
      authorId: req.auth!.userId,
    })
    .returning();
  res.status(201).json({ note: row });
});

// ── Parts: transactional stock deduction / return ───────────────────────────
const applyPartSchema = z.object({
  inventoryItemId: z.string().uuid(),
  qty: z.number().int().positive().max(100000),
  idempotencyKey: z.string().trim().max(120).optional(),
});

ticketsRouter.post("/:id/parts", requirePermission("ticket:parts"), validateBody(applyPartSchema), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as z.infer<typeof applyPartSchema>;
  const db = getDb();

  const result = await db.transaction(async (tx) => {
    const ticketRows = await tx
      .select()
      .from(repairTickets)
      .where(and(eq(repairTickets.id, String(req.params.id)), eq(repairTickets.organisationId, orgId)))
      .for("update")
      .limit(1);
    const ticket = ticketRows[0];
    if (!ticket || ticket.deletedAt) throw notFound("Repair ticket not found");
    if (ticket.status === "completed" || ticket.status === "cancelled") {
      throw badRequest("Parts cannot be applied to a completed or cancelled ticket");
    }

    // Idempotent replay: return the existing application instead of deducting twice.
    if (body.idempotencyKey) {
      const existing = await tx
        .select()
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.organisationId, orgId),
            eq(stockMovements.idempotencyKey, body.idempotencyKey),
          ),
        )
        .limit(1);
      if (existing[0]?.ticketPartId) {
        const [part] = await tx.select().from(ticketParts).where(eq(ticketParts.id, existing[0].ticketPartId)).limit(1);
        if (part) return { part, itemQuantity: null as number | null, replayed: true };
      }
    }

    const itemRows = await tx
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.id, body.inventoryItemId),
          eq(inventoryItems.organisationId, orgId),
          isNull(inventoryItems.deletedAt),
        ),
      )
      .for("update")
      .limit(1);
    const item = itemRows[0];
    if (!item) throw notFound("Inventory item not found");
    if (item.quantity < body.qty) {
      throw conflict(
        `Insufficient stock for "${item.name}": ${item.quantity} available, ${body.qty} requested. Negative stock is not allowed.`,
      );
    }
    const newQty = item.quantity - body.qty;
    await tx.update(inventoryItems).set({ quantity: newQty, updatedAt: new Date() }).where(eq(inventoryItems.id, item.id));

    const [part] = await tx
      .insert(ticketParts)
      .values({
        organisationId: orgId,
        ticketId: ticket.id,
        inventoryItemId: item.id,
        itemNameSnapshot: item.name,
        skuSnapshot: item.sku,
        qty: body.qty,
        unitCostCents: item.costPriceCents,
        unitPriceCents: item.sellingPriceCents,
        appliedById: req.auth!.userId,
      })
      .returning();

    await tx.insert(stockMovements).values({
      organisationId: orgId,
      inventoryItemId: item.id,
      ticketId: ticket.id,
      ticketPartId: part.id,
      type: "used_on_ticket",
      quantityDelta: -body.qty,
      balanceAfter: newQty,
      reason: `Applied to repair ${ticket.number}`,
      idempotencyKey: body.idempotencyKey ?? null,
      performedById: req.auth!.userId,
    });
    return { part, itemQuantity: newQty, replayed: false };
  });

  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "ticket.part_applied", entityType: "ticket_part", entityId: result.part.id, metadata: { qty: result.part.qty, replayed: result.replayed }, ipAddress: req.ip ?? null });
  res.status(201).json({ part: result.part, itemQuantity: result.itemQuantity, replayed: result.replayed });
});

ticketsRouter.post("/:id/parts/:partId/return", requirePermission("ticket:parts"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const db = getDb();
  const returned = await db.transaction(async (tx) => {
    const partRows = await tx
      .select()
      .from(ticketParts)
      .where(
        and(
          eq(ticketParts.id, String(req.params.partId)),
          eq(ticketParts.ticketId, String(req.params.id)),
          eq(ticketParts.organisationId, orgId),
        ),
      )
      .for("update")
      .limit(1);
    const part = partRows[0];
    if (!part) throw notFound("Ticket part not found");
    if (part.status === "returned") throw conflict("This part has already been returned to stock");

    const itemRows = await tx
      .select()
      .from(inventoryItems)
      .where(and(eq(inventoryItems.id, part.inventoryItemId), eq(inventoryItems.organisationId, orgId)))
      .for("update")
      .limit(1);
    const item = itemRows[0];
    if (!item) throw notFound("Inventory item not found");
    const newQty = item.quantity + part.qty;
    await tx.update(inventoryItems).set({ quantity: newQty, updatedAt: new Date() }).where(eq(inventoryItems.id, item.id));
    await tx.insert(stockMovements).values({
      organisationId: orgId,
      inventoryItemId: item.id,
      ticketId: part.ticketId,
      ticketPartId: part.id,
      type: "returned_to_stock",
      quantityDelta: part.qty,
      balanceAfter: newQty,
      reason: "Part returned from repair ticket",
      idempotencyKey: `return:${part.id}`,
      performedById: req.auth!.userId,
    });
    const [updatedPart] = await tx
      .update(ticketParts)
      .set({ status: "returned", returnedById: req.auth!.userId, returnedAt: new Date() })
      .where(eq(ticketParts.id, part.id))
      .returning();
    return { part: updatedPart, itemQuantity: newQty };
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "ticket.part_returned", entityType: "ticket_part", entityId: returned.part.id, ipAddress: req.ip ?? null });
  res.json({ part: returned.part, itemQuantity: returned.itemQuantity });
});

// ── Photos ───────────────────────────────────────────────────────────────────
ticketsRouter.post("/:id/photos", requirePermission("ticket:photos"), upload.single("photo"), async (req: Request, res: Response) => {
  const ticket = await ticketInOrg(String(req.params.id), req.auth!.organisationId);
  const file = req.file;
  if (!file) throw badRequest("No photo file provided (field name: photo)");
  const stored = await saveFile({
    buffer: file.buffer,
    fileName: file.originalname,
    mimeType: file.mimetype,
    prefix: `tickets/${req.auth!.organisationId}`,
  });
  const [row] = await getDb()
    .insert(ticketPhotos)
    .values({
      organisationId: req.auth!.organisationId,
      ticketId: ticket.id,
      storageKey: stored.storageKey,
      fileName: stored.fileName,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
      caption: typeof req.body?.caption === "string" ? req.body.caption.slice(0, 300) : null,
      uploadedById: req.auth!.userId,
    })
    .returning();
  res.status(201).json({ photo: row });
});

ticketsRouter.get("/:id/photos/:photoId/download", requirePermission("ticket:read"), async (req: Request, res: Response) => {
  await ticketInOrg(String(req.params.id), req.auth!.organisationId);
  const rows = await getDb()
    .select()
    .from(ticketPhotos)
    .where(
      and(
        eq(ticketPhotos.id, String(req.params.photoId)),
        eq(ticketPhotos.ticketId, String(req.params.id)),
        eq(ticketPhotos.organisationId, req.auth!.organisationId),
      ),
    )
    .limit(1);
  if (!rows[0]) throw notFound("Photo not found");
  const buffer = await readFile(rows[0].storageKey);
  res.setHeader("Content-Type", rows[0].mimeType);
  res.setHeader("Content-Disposition", `inline; filename="${rows[0].fileName}"`);
  res.send(buffer);
});

// ── Customer tracking token management ──────────────────────────────────────
ticketsRouter.post("/:id/tracking-token", requirePermission("ticket:tracking"), validateBody(z.object({ expiresDays: z.number().int().min(1).max(365).default(30) })), async (req: Request, res: Response) => {
  const ticket = await ticketInOrg(String(req.params.id), req.auth!.organisationId);
  const token = generateToken();
  const expiresAt = addDays(new Date(), (req.body as { expiresDays: number }).expiresDays);
  await getDb()
    .update(repairTickets)
    .set({ trackingTokenHash: hashToken(token), trackingExpiresAt: expiresAt, trackingRevokedAt: null, updatedAt: new Date() })
    .where(eq(repairTickets.id, ticket.id));
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "ticket.tracking_token_created", entityType: "repair_ticket", entityId: ticket.id, ipAddress: req.ip ?? null });
  res.status(201).json({ token, path: `/track/${token}`, expiresAt });
});

ticketsRouter.delete("/:id/tracking-token", requirePermission("ticket:tracking"), async (req: Request, res: Response) => {
  const ticket = await ticketInOrg(String(req.params.id), req.auth!.organisationId);
  await getDb()
    .update(repairTickets)
    .set({ trackingRevokedAt: new Date(), updatedAt: new Date() })
    .where(eq(repairTickets.id, ticket.id));
  res.json({ ok: true });
});
