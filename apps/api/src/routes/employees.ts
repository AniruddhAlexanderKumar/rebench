import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { ROLES, type Role } from "@rebench/shared";
import { and, count, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { authTokens, sessions, users } from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { getEnv } from "../env.js";
import { notifyCustomer } from "../lib/notify.js";
import { logAudit } from "../lib/audit.js";
import { issueToken } from "./auth.js";
import { activeEmployeeCount, assertEmployeeWithinLimit, getOrgRow } from "./helpers.js";
import { effectivePlan } from "../billing/plans.js";

export const employeesRouter = Router();
employeesRouter.use(requireAuth);

function safeUser(u: typeof users.$inferSelect) {
  const { passwordHash: _omit, ...rest } = u;
  return rest;
}

employeesRouter.get("/", requirePermission("employee:invite"), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const rows = await getDb()
    .select()
    .from(users)
    .where(eq(users.organisationId, orgId))
    .orderBy(desc(users.createdAt));
  const invites = await getDb()
    .select()
    .from(authTokens)
    .where(
      and(
        eq(authTokens.organisationId, orgId),
        eq(authTokens.purpose, "invite"),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(authTokens.createdAt));
  res.json({
    employees: rows.map(safeUser),
    pendingInvites: invites.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt, createdAt: i.createdAt })),
  });
});

// Minimal assignable-staff list for ticket assignment forms (any ticket reader).
employeesRouter.get("/assignable", requirePermission("ticket:read"), async (req: Request, res: Response) => {
  const rows = await getDb()
    .select({ id: users.id, name: users.name, role: users.role, email: users.email })
    .from(users)
    .where(and(eq(users.organisationId, req.auth!.organisationId), isNull(users.disabledAt)))
    .orderBy(users.name);
  res.json({ employees: rows });
});

employeesRouter.post("/invite", requirePermission("employee:invite"), validateBody(z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(ROLES).refine((r) => r !== "owner", "Owners cannot be invited (ownership is set at registration)"),
})), async (req: Request, res: Response) => {
  const orgId = req.auth!.organisationId;
  const body = req.body as { email: string; role: Role };
  const db = getDb();
  const org = await getOrgRow(db, orgId);
  const plan = effectivePlan(org);
  const [activeCount, pendingRows] = await Promise.all([
    activeEmployeeCount(orgId),
    db.select({ value: count() }).from(authTokens).where(
      and(eq(authTokens.organisationId, orgId), eq(authTokens.purpose, "invite"), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())),
    ),
  ]);
  assertEmployeeWithinLimit(org, activeCount + Number(pendingRows[0]?.value ?? 0));
  void plan;

  const existing = await db.select().from(users).where(eq(users.email, body.email.toLowerCase())).limit(1);
  if (existing[0]) throw conflict("A user with this email already exists");

  const token = await issueToken({
    organisationId: orgId,
    email: body.email.toLowerCase(),
    role: body.role,
    purpose: "invite",
    createdById: req.auth!.userId,
    days: 1,
  });
  const appUrl = getEnv().APP_URL;
  if (getEnv().SMTP_HOST) await notifyCustomer({
    organisationId: orgId,
    type: "employee_invite",
    recipient: body.email,
    subject: `You've been invited to ${org.name} on Rebench`,
    body: `Hi,\n\n${req.auth!.name} invited you to join "${org.name}" on Rebench as ${body.role}.\nAccept your invitation (valid 7 days):\n${appUrl}/accept-invite?token=${token}`,
  });
  await logAudit({ organisationId: orgId, userId: req.auth!.userId, action: "employee.invited", entityType: "user", metadata: { email: body.email, role: body.role }, ipAddress: req.ip ?? null });
  res.status(201).json({ ok: true, inviteUrl: `${appUrl}/accept-invite?token=${encodeURIComponent(token)}`, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), emailDelivery: Boolean(getEnv().SMTP_HOST) });
});


employeesRouter.post("/invites/:id/revoke", requirePermission("employee:manage"), async (req: Request, res: Response) => {
  const db = getDb();
  const [invite] = await db.select().from(authTokens).where(and(eq(authTokens.id, String(req.params.id)), eq(authTokens.organisationId, req.auth!.organisationId), eq(authTokens.purpose, "invite"), isNull(authTokens.usedAt), isNull(authTokens.revokedAt))).limit(1);
  if (!invite) throw notFound("Pending invitation not found");
  await db.update(authTokens).set({ revokedAt: new Date(), usedAt: new Date() }).where(eq(authTokens.id, invite.id));
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "employee.invited_revoked", entityType: "auth_token", entityId: invite.id, metadata: { email: invite.email }, ipAddress: req.ip ?? null });
  res.json({ ok: true });
});

employeesRouter.patch("/:id/role", requirePermission("employee:manage"), validateBody(z.object({
  role: z.enum(ROLES),
})), async (req: Request, res: Response) => {
  const { role } = req.body as { role: Role };
  const db = getDb();
  const rows = await db.select().from(users)
    .where(and(eq(users.id, String(req.params.id)), eq(users.organisationId, req.auth!.organisationId))).limit(1);
  const target = rows[0];
  if (!target) throw notFound("Employee not found");
  if (target.id === req.auth!.userId && role !== "owner") {
    throw forbidden("You cannot demote yourself. Ask another owner to change your role.");
  }
  if (target.role === "owner" && role !== "owner") {
    const owners = await db.select({ id: users.id }).from(users).where(
      and(eq(users.organisationId, req.auth!.organisationId), eq(users.role, "owner"), isNull(users.disabledAt)),
    );
    if (owners.length <= 1) throw badRequest("An organisation must always keep at least one owner");
  }
  const [row] = await db.update(users).set({ role, updatedAt: new Date() }).where(eq(users.id, target.id)).returning();
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "employee.role_changed", entityType: "user", entityId: target.id, metadata: { role }, ipAddress: req.ip ?? null });
  res.json({ employee: safeUser(row) });
});

employeesRouter.post("/:id/disable", requirePermission("employee:manage"), async (req: Request, res: Response) => {
  const db = getDb();
  const rows = await db.select().from(users)
    .where(and(eq(users.id, String(req.params.id)), eq(users.organisationId, req.auth!.organisationId))).limit(1);
  const target = rows[0];
  if (!target) throw notFound("Employee not found");
  if (target.id === req.auth!.userId) throw badRequest("You cannot disable your own account");
  if (target.role === "owner") {
    const owners = await db.select({ id: users.id }).from(users).where(
      and(eq(users.organisationId, req.auth!.organisationId), eq(users.role, "owner"), isNull(users.disabledAt)),
    );
    if (owners.length <= 1) throw badRequest("An organisation must always keep at least one active owner");
  }
  await db.transaction(async (tx) => {
    await tx.update(users).set({ disabledAt: new Date(), updatedAt: new Date() }).where(eq(users.id, target.id));
    await tx.delete(sessions).where(eq(sessions.userId, target.id));
  });
  await logAudit({ organisationId: req.auth!.organisationId, userId: req.auth!.userId, action: "employee.disabled", entityType: "user", entityId: target.id, ipAddress: req.ip ?? null });
  res.json({ ok: true });
});

employeesRouter.post("/:id/enable", requirePermission("employee:manage"), async (req: Request, res: Response) => {
  const db = getDb();
  const org = await getOrgRow(db, req.auth!.organisationId);
  const active = await activeEmployeeCount(org.id);
  const rows = await db.select().from(users)
    .where(and(eq(users.id, String(req.params.id)), eq(users.organisationId, req.auth!.organisationId))).limit(1);
  const target = rows[0];
  if (!target) throw notFound("Employee not found");
  if (target.disabledAt) assertEmployeeWithinLimit(org, active);
  const [row] = await db.update(users).set({ disabledAt: null, updatedAt: new Date() }).where(eq(users.id, target.id)).returning();
  res.json({ employee: safeUser(row) });
});
