import { Router, type NextFunction, type Request, type Response } from "express";
import { desc, eq } from "drizzle-orm";
import rateLimit from "express-rate-limit";
import ExcelJS from "exceljs";
import { z } from "zod";
import { getDb } from "../db/client.js";
import {
  intelligenceAdmins,
  intelligenceAuditLogs,
  intelligenceSessions,
  type intelligenceAdmins as adminsTable,
} from "../db/schema.js";
import { ApiError, badRequest, forbidden, unauthorized } from "../lib/errors.js";
import {
  ensureIntelligenceAdmin,
  intelligenceAdminEmail,
  logIntelligenceAudit,
  type IntelligenceAdmin,
} from "../lib/intelligence.js";
import { hashPassword, verifyPassword } from "../lib/passwords.js";
import { generateTotpSecret, otpauthUrl, verifyTotp } from "../lib/totp.js";
import { generateToken, hashToken } from "../lib/tokens.js";
import { parseCookies } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { getEnv } from "../env.js";
import {
  computeIntelligenceStats,
  SUPPRESSION_THRESHOLD,
  type CategoryRow,
  type IntelligenceStats,
} from "../intelligence/stats.js";

/**
 * Rebench Intelligence — private platform-admin API.
 * Entirely separate from tenant auth: its own admin table, its own cookie
 * (`rebench_intel_session`, scoped to /api/intelligence), TOTP 2FA, forced
 * password change on first login, lockout + rate limiting, and audit logs.
 * Normal Rebench sessions are never accepted here (and vice versa).
 */

const COOKIE_NAME = "rebench_intel_session";
const FULL_SESSION_MS = 8 * 60 * 60 * 1000;
const MFA_PENDING_MS = 5 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;

type AdminRow = typeof adminsTable.$inferSelect;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      intelAdmin?: AdminRow;
      intelSessionId?: string;
    }
  }
}

function cookieOptions(maxAgeMs: number) {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.COOKIE_SECURE || env.NODE_ENV === "production",
    path: "/api/intelligence",
    maxAge: maxAgeMs,
  };
}

function publicAdmin(admin: AdminRow) {
  return {
    email: admin.email,
    mustChangePassword: admin.mustChangePassword,
    mfaEnabled: admin.mfaEnabled,
    ready: !admin.mustChangePassword && admin.mfaEnabled,
    lastLoginAt: admin.lastLoginAt,
  };
}

async function createIntelSession(
  adminId: string,
  scope: "full" | "mfa_pending",
  req: Request,
  maxAgeMs: number,
): Promise<string> {
  const token = generateToken(32);
  await getDb().insert(intelligenceSessions).values({
    adminId,
    tokenHash: hashToken(token),
    scope,
    expiresAt: new Date(Date.now() + maxAgeMs),
    ipAddress: req.ip ?? null,
    userAgent: req.headers["user-agent"] ?? null,
  });
  return token;
}

async function resolveIntelSession(
  req: Request,
  scope: "full" | "mfa_pending",
): Promise<{ admin: AdminRow; sessionId: string } | null> {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  const [row] = await getDb()
    .select({ session: intelligenceSessions, admin: intelligenceAdmins })
    .from(intelligenceSessions)
    .innerJoin(intelligenceAdmins, eq(intelligenceSessions.adminId, intelligenceAdmins.id))
    .where(eq(intelligenceSessions.tokenHash, hashToken(token)))
    .limit(1);
  if (!row) return null;
  if (row.session.scope !== scope) return null;
  if (row.session.expiresAt.getTime() < Date.now()) return null;
  await getDb()
    .update(intelligenceSessions)
    .set({ lastSeenAt: new Date() })
    .where(eq(intelligenceSessions.id, row.session.id));
  return { admin: row.admin, sessionId: row.session.id };
}

/** Any full Intelligence session (pre-ready steps are allowed). */
async function requireIntelFull(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const resolved = await resolveIntelSession(req, "full");
    if (!resolved) throw unauthorized("Intelligence session required");
    req.intelAdmin = resolved.admin;
    req.intelSessionId = resolved.sessionId;
    next();
  } catch (err) {
    next(err);
  }
}

/** Full session + password changed + MFA enrolled — required for all data. */
async function requireIntelReady(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const resolved = await resolveIntelSession(req, "full");
    if (!resolved) throw unauthorized("Intelligence session required");
    req.intelAdmin = resolved.admin;
    req.intelSessionId = resolved.sessionId;
    if (resolved.admin.mustChangePassword) {
      throw new ApiError(403, "intelligence_password_change_required", "You must change the initial password before continuing.");
    }
    if (!resolved.admin.mfaEnabled) {
      throw new ApiError(403, "intelligence_mfa_setup_required", "Two-factor authentication must be set up before accessing Intelligence data.");
    }
    next();
  } catch (err) {
    next(err);
  }
}

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});
const mfaVerifySchema = z.object({
  preAuthToken: z.string().min(10).max(300),
  code: z.string().trim().min(6).max(12),
});
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200),
});
const mfaCodeSchema = z.object({ code: z.string().trim().min(6).max(12) });

const testMode = () => getEnv().NODE_ENV === "test";
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: testMode() ? 10000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many Intelligence login attempts. Try again later." } },
});
const mfaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: testMode() ? 10000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many verification attempts. Try again later." } },
});

export const intelligenceRouter = Router();

intelligenceRouter.post("/login", loginLimiter, validateBody(loginSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof loginSchema>;
  const email = body.email.toLowerCase();
  const db = getDb();

  const admin = await ensureIntelligenceAdmin();
  if (!admin) {
    throw new ApiError(
      503,
      "intelligence_not_configured",
      "Rebench Intelligence is not provisioned. Set INTELLIGENCE_INITIAL_PASSWORD on the API and retry.",
    );
  }
  if (email !== intelligenceAdminEmail() || email !== admin.email) {
    await logIntelligenceAudit(null, "login_failed_unknown_email", req, { emailAttempted: email });
    throw unauthorized("Invalid email or password");
  }
  if (admin.lockedUntil && admin.lockedUntil.getTime() > Date.now()) {
    await logIntelligenceAudit(admin.id, "login_locked", req);
    throw new ApiError(429, "intelligence_locked", "This administrator account is temporarily locked after repeated failed attempts. Try again later.");
  }

  const ok = await verifyPassword(body.password, admin.passwordHash);
  if (!ok) {
    const attempts = admin.failedAttempts + 1;
    const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_MS) : null;
    await db
      .update(intelligenceAdmins)
      .set({ failedAttempts: attempts, lockedUntil, updatedAt: new Date() })
      .where(eq(intelligenceAdmins.id, admin.id));
    await logIntelligenceAudit(admin.id, "login_failed", req, { failedAttempts: attempts, locked: Boolean(lockedUntil) });
    throw unauthorized("Invalid email or password");
  }

  await db
    .update(intelligenceAdmins)
    .set({ failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(intelligenceAdmins.id, admin.id));

  if (admin.mfaEnabled && !admin.mustChangePassword) {
    const preAuthToken = await createIntelSession(admin.id, "mfa_pending", req, MFA_PENDING_MS);
    await logIntelligenceAudit(admin.id, "login_password_verified_mfa_pending", req);
    res.json({ requiresMfa: true, preAuthToken });
    return;
  }

  const token = await createIntelSession(admin.id, "full", req, FULL_SESSION_MS);
  res.cookie(COOKIE_NAME, token, cookieOptions(FULL_SESSION_MS));
  await logIntelligenceAudit(admin.id, "login_success", req);
  res.json({ requiresMfa: false, admin: publicAdmin({ ...admin, lastLoginAt: new Date() }) });
});

intelligenceRouter.post("/mfa/verify", mfaLimiter, validateBody(mfaVerifySchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof mfaVerifySchema>;
  const db = getDb();
  const [row] = await db
    .select({ session: intelligenceSessions, admin: intelligenceAdmins })
    .from(intelligenceSessions)
    .innerJoin(intelligenceAdmins, eq(intelligenceSessions.adminId, intelligenceAdmins.id))
    .where(eq(intelligenceSessions.tokenHash, hashToken(body.preAuthToken)))
    .limit(1);
  if (!row || row.session.scope !== "mfa_pending" || row.session.expiresAt.getTime() < Date.now()) {
    throw unauthorized("Verification session expired. Please log in again.");
  }
  const admin = row.admin;
  if (!admin.mfaSecret || !verifyTotp(admin.mfaSecret, body.code)) {
    await logIntelligenceAudit(admin.id, "mfa_verification_failed", req);
    throw unauthorized("Invalid verification code");
  }
  await db.delete(intelligenceSessions).where(eq(intelligenceSessions.id, row.session.id));
  const token = await createIntelSession(admin.id, "full", req, FULL_SESSION_MS);
  res.cookie(COOKIE_NAME, token, cookieOptions(FULL_SESSION_MS));
  await logIntelligenceAudit(admin.id, "login_success_mfa", req);
  res.json({ admin: publicAdmin(admin) });
});

intelligenceRouter.post("/logout", async (req: Request, res: Response) => {
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) {
    await getDb().delete(intelligenceSessions).where(eq(intelligenceSessions.tokenHash, hashToken(token)));
  }
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(0), maxAge: undefined });
  res.json({ ok: true });
});

intelligenceRouter.get("/me", requireIntelFull, async (req: Request, res: Response) => {
  res.json({ admin: publicAdmin(req.intelAdmin!) });
});

intelligenceRouter.post("/change-password", requireIntelFull, validateBody(changePasswordSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof changePasswordSchema>;
  const admin = req.intelAdmin!;
  if (!(await verifyPassword(body.currentPassword, admin.passwordHash))) {
    throw unauthorized("Current password is incorrect");
  }
  if (body.currentPassword === body.newPassword) {
    throw badRequest("New password must be different from the current password");
  }
  const [updated] = await getDb()
    .update(intelligenceAdmins)
    .set({ passwordHash: await hashPassword(body.newPassword), mustChangePassword: false, updatedAt: new Date() })
    .where(eq(intelligenceAdmins.id, admin.id))
    .returning();
  // Revoke any other Intelligence sessions after a credential change.
  await getDb().delete(intelligenceSessions).where(eq(intelligenceSessions.adminId, admin.id));
  // Re-issue the current session so the admin stays signed in.
  const token = await createIntelSession(admin.id, "full", req, FULL_SESSION_MS);
  res.cookie(COOKIE_NAME, token, cookieOptions(FULL_SESSION_MS));
  await logIntelligenceAudit(admin.id, "password_changed", req);
  res.json({ admin: publicAdmin(updated) });
});

intelligenceRouter.post("/mfa/setup", requireIntelFull, async (req: Request, res: Response) => {
  const admin = req.intelAdmin!;
  if (admin.mustChangePassword) {
    throw forbidden("Change the initial password before setting up two-factor authentication.");
  }
  const secret = generateTotpSecret();
  await getDb()
    .update(intelligenceAdmins)
    .set({ mfaPendingSecret: secret, updatedAt: new Date() })
    .where(eq(intelligenceAdmins.id, admin.id));
  await logIntelligenceAudit(admin.id, "mfa_setup_started", req);
  res.json({ secret, otpauthUrl: otpauthUrl(secret, admin.email) });
});

intelligenceRouter.post("/mfa/verify-setup", mfaLimiter, requireIntelFull, validateBody(mfaCodeSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof mfaCodeSchema>;
  const admin = req.intelAdmin!;
  if (!admin.mfaPendingSecret) throw badRequest("No pending two-factor setup. Start setup again.");
  if (!verifyTotp(admin.mfaPendingSecret, body.code)) {
    await logIntelligenceAudit(admin.id, "mfa_setup_verification_failed", req);
    throw unauthorized("Invalid verification code");
  }
  const [updated] = await getDb()
    .update(intelligenceAdmins)
    .set({ mfaSecret: admin.mfaPendingSecret, mfaPendingSecret: null, mfaEnabled: true, updatedAt: new Date() })
    .where(eq(intelligenceAdmins.id, admin.id))
    .returning();
  await logIntelligenceAudit(admin.id, "mfa_setup_completed", req);
  res.json({ admin: publicAdmin(updated) });
});

function parseRange(req: Request): { from: Date; to: Date } {
  const toRaw = String(req.query.to ?? "");
  const fromRaw = String(req.query.from ?? "");
  const to = toRaw ? new Date(toRaw) : new Date();
  const from = fromRaw ? new Date(fromRaw) : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw badRequest("Invalid date range");
  if (from.getTime() > to.getTime()) throw badRequest("`from` must be before `to`");
  if (to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1000) throw badRequest("Date range must not exceed 366 days");
  return { from, to };
}

intelligenceRouter.get("/dashboard", requireIntelReady, async (req: Request, res: Response) => {
  const { from, to } = parseRange(req);
  const stats = await computeIntelligenceStats(from, to);
  await logIntelligenceAudit(req.intelAdmin!.id, "dashboard_viewed", req, {
    from: from.toISOString(),
    to: to.toISOString(),
  });
  res.json(stats);
});

intelligenceRouter.get("/audit-logs", requireIntelReady, async (req: Request, res: Response) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));
  const rows = await getDb()
    .select()
    .from(intelligenceAuditLogs)
    .orderBy(desc(intelligenceAuditLogs.createdAt))
    .limit(limit);
  res.json({ auditLogs: rows });
});

// ── Exports ───────────────────────────────────────────────────────────────────

type ExportReport = "full" | "platform" | "commercial" | "industry" | "product";

interface ExportRow {
  section: string;
  metric: string;
  category: string;
  value: string;
  organisations: string;
  suppressed: boolean;
}

function categoryRows(section: string, rows: CategoryRow[]): ExportRow[] {
  return rows.map((r) => ({
    section,
    metric: section,
    category: r.label,
    value: r.suppressed ? "" : String(r.count ?? ""),
    organisations: r.suppressed ? "" : String(r.organisations ?? ""),
    suppressed: r.suppressed,
  }));
}

function buildExportRows(stats: IntelligenceStats, report: ExportReport): ExportRow[] {
  const rows: ExportRow[] = [];
  const add = (section: string, metric: string, value: string) =>
    rows.push({ section, metric, category: "", value, organisations: "", suppressed: false });

  if (report === "full" || report === "platform") {
    const p = stats.platform;
    add("Platform", "Total registered users", String(p.totalUsers));
    add("Platform", "Total organisations", String(p.totalOrganisations));
    add("Platform", "Active organisations (in range)", String(p.activeOrganisations));
    add("Platform", "Daily active users", String(p.dailyActiveUsers));
    add("Platform", "Weekly active users", String(p.weeklyActiveUsers));
    add("Platform", "Monthly active users", String(p.monthlyActiveUsers));
    add("Platform", "New users (in range)", String(p.newUsers));
    add("Platform", "New organisations (in range)", String(p.newOrganisations));
    add("Platform", "Retention cohort users", String(p.retention.cohortUsers));
    add("Platform", "Retention retained users", String(p.retention.retainedUsers));
    add("Platform", "Retention rate", p.retention.rate === null ? "" : p.retention.rate.toFixed(4));
    for (const d of p.registrationsByDay) add("Platform registrations by day", d.day, String(d.count));
  }

  if (report === "full" || report === "commercial") {
    const c = stats.commercial;
    add("Commercial", "Paying organisations", String(c.payingOrganisations));
    add("Commercial", "MRR (INR)", (c.mrrCents / 100).toFixed(2));
    add("Commercial", "ARR (INR)", (c.arrCents / 100).toFixed(2));
    add("Commercial", "Subscription conversion rate", c.conversionRate === null ? "" : c.conversionRate.toFixed(4));
    add("Commercial", "Churned organisations (in range)", String(c.churnedOrganisations));
    add("Commercial", "Churn rate", c.churnRate === null ? "" : c.churnRate.toFixed(4));
    add("Commercial", "Payment failures (in range)", String(c.paymentFailures));
    add("Commercial", "Subscription revenue collected (INR)", (c.subscriptionRevenueCents / 100).toFixed(2));
    for (const d of c.distribution) add("Commercial distribution", d.plan, String(d.organisations));
  }

  if (report === "full" || report === "industry") {
    const ind = stats.industry as {
      status: string;
      deviceCategories: CategoryRow[];
      faultCategories: CategoryRow[];
      replacedComponents: CategoryRow[];
      warrantyClaimsByMonth: CategoryRow[];
      warrantyClaimCount: number | null;
      averageTurnaroundHours: number | null;
      completionRate: number | null;
      ticketsCreated: number | null;
      averageBilledCents: number | null;
      totalBilledCents: number | null;
    };
    if (ind.status !== "ok") {
      add("Industry", "Status", `Insufficient opted-in organisations (< ${SUPPRESSION_THRESHOLD})`);
    } else {
      rows.push(...categoryRows("Device categories", ind.deviceCategories));
      rows.push(...categoryRows("Fault categories", ind.faultCategories));
      rows.push(...categoryRows("Replaced components", ind.replacedComponents));
      rows.push(...categoryRows("Warranty claims by month", ind.warrantyClaimsByMonth));
      add("Industry", "Warranty claim count", String(ind.warrantyClaimCount ?? ""));
      add("Industry", "Average turnaround (hours)", ind.averageTurnaroundHours === null ? "" : String(ind.averageTurnaroundHours));
      add("Industry", "Completion rate", ind.completionRate === null ? "" : ind.completionRate.toFixed(4));
      add("Industry", "Tickets created (opted-in orgs)", String(ind.ticketsCreated ?? ""));
      add("Industry", "Average billed per invoice (INR)", ind.averageBilledCents === null ? "" : (ind.averageBilledCents / 100).toFixed(2));
      add("Industry", "Total billed (INR)", ind.totalBilledCents === null ? "" : (ind.totalBilledCents / 100).toFixed(2));
    }
  }

  if (report === "full" || report === "product") {
    for (const f of stats.product.featureUsage) {
      rows.push({
        section: "Product feature usage",
        metric: f.feature,
        category: "",
        value: String(f.events),
        organisations: String(f.organisations),
        suppressed: false,
      });
    }
    add("Product", "Failed notifications (in range)", String(stats.product.processingErrors.failedNotifications));
    add("Product", "Payment failures (in range)", String(stats.product.processingErrors.paymentFailures));
    add("Product", "HTTP requests since API boot", String(stats.product.performance.requests));
    add("Product", "HTTP 5xx since API boot", String(stats.product.performance.errors5xx));
    add("Product", "Avg HTTP duration since boot (ms)", String(stats.product.performance.avgDurationMs));
    add("Product", "Customer feedback collected", stats.product.feedback.collected ? String(stats.product.feedback.count) : "Not collected");
  }

  return rows;
}

function csvEscape(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

intelligenceRouter.get("/export", requireIntelReady, async (req: Request, res: Response) => {
  const format = String(req.query.format ?? "csv");
  const reportRaw = String(req.query.report ?? "full");
  if (!["csv", "xlsx"].includes(format)) throw badRequest("format must be csv or xlsx");
  if (!["full", "platform", "commercial", "industry", "product"].includes(reportRaw)) {
    throw badRequest("Invalid report type");
  }
  const report = reportRaw as ExportReport;
  const { from, to } = parseRange(req);
  const stats = await computeIntelligenceStats(from, to);
  const rows = buildExportRows(stats, report);
  const suppressedCount = rows.filter((r) => r.suppressed).length;

  await logIntelligenceAudit(req.intelAdmin!.id, "export_generated", req, {
    format,
    report,
    from: from.toISOString(),
    to: to.toISOString(),
    rows: rows.length,
    suppressedRows: suppressedCount,
  });

  const stamp = `${from.toISOString().slice(0, 10)}_to_${to.toISOString().slice(0, 10)}`;

  if (format === "csv") {
    const header = "section,metric,category,value,organisations,suppressed";
    const lines = rows.map((r) =>
      [r.section, r.metric, r.category, r.suppressed ? "" : r.value, r.suppressed ? "" : r.organisations, r.suppressed ? "true" : "false"]
        .map(csvEscape)
        .join(","),
    );
    const body = [header, ...lines].join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="rebench-intelligence-${report}-${stamp}.csv"`);
    res.send(body);
    return;
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Rebench Intelligence";
  workbook.created = new Date();
  const summary = workbook.addWorksheet("Summary");
  summary.addRows([
    ["Rebench Intelligence export"],
    ["Report", report],
    ["From", from.toISOString()],
    ["To", to.toISOString()],
    ["Generated at", new Date().toISOString()],
    ["Opted-in organisations (industry)", stats.privacy.optedInOrganisations],
    ["Suppression threshold (organisations)", SUPPRESSION_THRESHOLD],
    ["Suppressed rows", suppressedCount],
    ["Note", "Aggregated data only — no personal identifiers or confidential customer records."],
  ]);
  const sections = [...new Set(rows.map((r) => r.section))];
  for (const section of sections) {
    const sheet = workbook.addWorksheet(section.slice(0, 31));
    sheet.addRow(["Metric / category", "Value", "Organisations", "Suppressed"]);
    for (const r of rows.filter((x) => x.section === section)) {
      sheet.addRow([
        r.category ? `${r.metric}: ${r.category}` : r.metric,
        r.suppressed ? `Suppressed (< ${SUPPRESSION_THRESHOLD} organisations)` : r.value,
        r.suppressed ? "" : r.organisations,
        r.suppressed ? "yes" : "no",
      ]);
    }
  }
  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="rebench-intelligence-${report}-${stamp}.xlsx"`);
  res.send(Buffer.from(buffer));
});

// Re-exported for tests / provisioning checks.
export { ensureIntelligenceAdmin };
export type { IntelligenceAdmin };
