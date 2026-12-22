import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { authTokens, branches, organisations, users, sessions } from "../db/schema.js";
import { hashPassword, verifyPassword } from "../lib/passwords.js";
import { addDays, generateToken, hashToken } from "../lib/tokens.js";
import { ApiError, badRequest, conflict, notFound, unauthorized } from "../lib/errors.js";
import { createSession, destroySession, requireAuth, sessionCookieOptions } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { getEnv } from "../env.js";
import { notifyCustomer } from "../lib/notify.js";
import { logAudit } from "../lib/audit.js";
import { effectivePlan } from "../billing/plans.js";
import { activeEmployeeCount, assertEmployeeWithinLimit, getOrgRow, ticketsCreatedThisMonth } from "./helpers.js";

export const registerSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  ownerName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(200),
  phone: z.string().trim().max(30).optional(),
  /** Optional consent to contribute anonymised data to industry benchmarking. */
  analyticsOptIn: z.boolean().optional(),
});
export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(200),
});

const email = z.string().trim().email().max(254);

function setSessionCookie(res: Response, token: string): void {
  res.cookie(getEnv().SESSION_COOKIE_NAME, token, sessionCookieOptions());
}

export function publicUser(u: typeof users.$inferSelect) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone,
    role: u.role,
    organisationId: u.organisationId,
    emailVerified: Boolean(u.emailVerifiedAt),
    createdAt: u.createdAt,
  };
}

export async function issueToken(params: {
  userId?: string | null;
  organisationId?: string | null;
  email: string;
  role?: "owner" | "manager" | "technician" | "receptionist";
  purpose: "verify_email" | "password_reset" | "invite";
  createdById?: string | null;
  days?: number;
}): Promise<string> {
  const token = generateToken();
  await getDb().insert(authTokens).values({
    userId: params.userId ?? null,
    organisationId: params.organisationId ?? null,
    email: params.email.toLowerCase(),
    role: params.role ?? null,
    purpose: params.purpose,
    tokenHash: hashToken(token),
    expiresAt: addDays(new Date(), params.days ?? 1),
    createdById: params.createdById ?? null,
  });
  return token;
}

async function consumeToken(token: string, purpose: "verify_email" | "password_reset" | "invite") {
  const rows = await getDb()
    .select()
    .from(authTokens)
    .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.purpose, purpose)))
    .limit(1);
  const row = rows[0];
  if (!row || row.usedAt || row.expiresAt.getTime() < Date.now()) {
    throw badRequest("This link is invalid or has expired. Please request a new one.");
  }
  return row;
}

export const authRouter = Router();

// POST /api/auth/register — create organisation + owner, start a session.
authRouter.post("/register", validateBody(registerSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof registerSchema>;
  const db = getDb();
  const existing = await db.select().from(users).where(eq(users.email, body.email.toLowerCase())).limit(1);
  if (existing[0]) throw conflict("An account with this email already exists. Please log in.");

  const passwordHash = await hashPassword(body.password);
  const created = await db.transaction(async (tx) => {
    const [org] = await tx
      .insert(organisations)
      .values({
        name: body.businessName,
        email: body.email.toLowerCase(),
        phone: body.phone ?? null,
        analyticsOptIn: body.analyticsOptIn ?? false,
        analyticsOptedInAt: body.analyticsOptIn ? new Date() : null,
      })
      .returning();
    await tx.insert(branches).values({ organisationId: org.id, name: "Main branch", isDefault: true });
    const [user] = await tx
      .insert(users)
      .values({
        organisationId: org.id,
        email: body.email.toLowerCase(),
        name: body.ownerName,
        phone: body.phone ?? null,
        passwordHash,
        role: "owner",
      })
      .returning();
    return { org, user };
  });

  const verifyToken = await issueToken({
    userId: created.user.id,
    organisationId: created.org.id,
    email: created.user.email,
    purpose: "verify_email",
    days: 2,
  });
  const appUrl = getEnv().APP_URL;
  await notifyCustomer({
    organisationId: created.org.id,
    type: "email_verification",
    recipient: created.user.email,
    subject: "Verify your Rebench email",
    body: `Hi ${created.user.name},\n\nWelcome to Rebench. Verify your email address to secure your account:\n${appUrl}/verify-email?token=${verifyToken}\n\nIf you did not create this account, ignore this email.`,
  });
  await logAudit({
    organisationId: created.org.id,
    userId: created.user.id,
    action: "organisation.created",
    entityType: "organisation",
    entityId: created.org.id,
    ipAddress: req.ip ?? null,
  });

  const rawToken = generateToken();
  await createSession({ userId: created.user.id, organisationId: created.org.id, req, token: rawToken });
  setSessionCookie(res, rawToken);
  res.status(201).json({
    user: publicUser(created.user),
    organisation: { id: created.org.id, name: created.org.name, plan: created.org.plan },
  });
});

// POST /api/auth/login
authRouter.post("/login", validateBody(loginSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof loginSchema>;
  const db = getDb();
  const rows = await db.select().from(users).where(eq(users.email, body.email.toLowerCase())).limit(1);
  const user = rows[0];
  // Constant-ish response for unknown email vs wrong password.
  if (!user || !(await verifyPassword(body.password, user.passwordHash))) {
    throw new ApiError(401, "invalid_credentials", "Invalid email or password");
  }
  if (user.disabledAt) throw unauthorized("This account has been disabled. Contact your business owner.");
  await db.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user.id));
  const rawToken = generateToken();
  await createSession({ userId: user.id, organisationId: user.organisationId, req, token: rawToken });
  setSessionCookie(res, rawToken);
  const org = await getOrgRow(db, user.organisationId);
  res.json({
    user: publicUser({ ...user, lastLoginAt: new Date() }),
    organisation: { id: org.id, name: org.name, plan: effectivePlan(org).id },
  });
});

// POST /api/auth/logout
authRouter.post("/logout", async (req: Request, res: Response) => {
  await destroySession(req);
  res.clearCookie(getEnv().SESSION_COOKIE_NAME, { path: "/" });
  res.json({ ok: true });
});

// GET /api/auth/me
authRouter.get("/me", requireAuth, async (req: Request, res: Response) => {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, req.auth!.userId)).limit(1);
  if (!user) throw unauthorized();
  const org = await getOrgRow(db, user.organisationId);
  const plan = effectivePlan(org);
  const [employees, tickets] = await Promise.all([
    activeEmployeeCount(org.id),
    ticketsCreatedThisMonth(org.id),
  ]);
  res.json({
    user: publicUser(user),
    organisation: {
      id: org.id,
      name: org.name,
      email: org.email,
      phone: org.phone,
      address: org.address,
      gstin: org.gstin,
      currency: org.currency,
      taxRateBps: org.taxRateBps,
      plan: plan.id,
      planStatus: org.planStatus,
      currentPeriodEnd: org.currentPeriodEnd,
      cancelAtPeriodEnd: org.cancelAtPeriodEnd,
    },
    usage: { employees, ticketsThisMonth: tickets },
    plan,
  });
});

// POST /api/auth/verify-email
authRouter.post(
  "/verify-email",
  validateBody(z.object({ token: z.string().min(10) })),
  async (req: Request, res: Response) => {
    const row = await consumeToken((req.body as { token: string }).token, "verify_email");
    const db = getDb();
    await db.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, row.id));
    if (row.userId) {
      await db
        .update(users)
        .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, row.userId));
    }
    res.json({ ok: true });
  },
);

// POST /api/auth/forgot-password — always returns the same generic response.
authRouter.post(
  "/forgot-password",
  validateBody(z.object({ email })),
  async (req: Request, res: Response) => {
    const db = getDb();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, (req.body as { email: string }).email.toLowerCase()))
      .limit(1);
    if (user && !user.disabledAt) {
      const token = await issueToken({
        userId: user.id,
        organisationId: user.organisationId,
        email: user.email,
        purpose: "password_reset",
        days: 1,
      });
      const appUrl = getEnv().APP_URL;
      await notifyCustomer({
        organisationId: user.organisationId,
        type: "password_reset",
        recipient: user.email,
        subject: "Reset your Rebench password",
        body: `Hi ${user.name},\n\nReset your Rebench password (link valid 24 hours):\n${appUrl}/reset-password?token=${token}\n\nIf you did not request this, ignore this email.`,
      });
    }
    res.json({ ok: true, message: "If an account exists for that email, a reset link has been sent." });
  },
);

// POST /api/auth/reset-password
authRouter.post(
  "/reset-password",
  validateBody(z.object({ token: z.string().min(10), newPassword: z.string().min(8).max(200) })),
  async (req: Request, res: Response) => {
    const { token, newPassword } = req.body as { token: string; newPassword: string };
    const row = await consumeToken(token, "password_reset");
    if (!row.userId) throw badRequest("Invalid reset link");
    const db = getDb();
    const passwordHash = await hashPassword(newPassword);
    await db.transaction(async (tx) => {
      await tx.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, row.id));
      await tx
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(users.id, row.userId!));
      // Force re-login everywhere after a password reset.
      await tx.delete(sessions).where(eq(sessions.userId, row.userId!));
    });
    res.json({ ok: true });
  },
);

// POST /api/auth/invite-info — preview an employee invitation.
authRouter.post(
  "/invite-info",
  validateBody(z.object({ token: z.string().min(10) })),
  async (req: Request, res: Response) => {
    const row = await consumeToken((req.body as { token: string }).token, "invite");
    const db = getDb();
    let orgName = "your Rebench organisation";
    if (row.organisationId) {
      const [Org] = await db.select().from(organisations).where(eq(organisations.id, row.organisationId)).limit(1);
      if (Org) orgName = Org.name;
    }
    res.json({ email: row.email, role: row.role, organisationName: orgName });
  },
);

// POST /api/auth/accept-invite
authRouter.post(
  "/accept-invite",
  validateBody(
    z.object({
      token: z.string().min(10),
      name: z.string().trim().min(2).max(120),
      password: z.string().min(8).max(200),
      phone: z.string().trim().max(30).optional(),
    }),
  ),
  async (req: Request, res: Response) => {
    const body = req.body as { token: string; name: string; password: string; phone?: string };
    const row = await consumeToken(body.token, "invite");
    if (!row.organisationId || !row.role) throw badRequest("Invalid invitation");
    const db = getDb();
    const existing = await db.select().from(users).where(eq(users.email, row.email)).limit(1);
    if (existing[0]) throw conflict("An account with this email already exists. Please log in.");

    const passwordHash = await hashPassword(body.password);
    const user = await db.transaction(async (tx) => {
      const orgRows = await tx
        .select()
        .from(organisations)
        .where(eq(organisations.id, row.organisationId!))
        .limit(1);
      const org = orgRows[0];
      if (!org) throw notFound("Organisation not found");
      const countRows = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.organisationId, org.id), isNull(users.disabledAt)));
      assertEmployeeWithinLimit(org, countRows.length);
      await tx.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, row.id));
      const [created] = await tx
        .insert(users)
        .values({
          organisationId: org.id,
          email: row.email,
          name: body.name,
          phone: body.phone ?? null,
          passwordHash,
          role: row.role!,
          emailVerifiedAt: new Date(),
        })
        .returning();
      return created;
    });

    await logAudit({
      organisationId: user.organisationId,
      userId: user.id,
      action: "employee.invited_accepted",
      entityType: "user",
      entityId: user.id,
      ipAddress: req.ip ?? null,
    });
    const rawToken = generateToken();
    await createSession({ userId: user.id, organisationId: user.organisationId, req, token: rawToken });
    setSessionCookie(res, rawToken);
    res.status(201).json({ user: publicUser(user) });
  },
);
