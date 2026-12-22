import type { Request } from "express";
import { eq, lt } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { intelligenceAdmins, intelligenceAuditLogs } from "../db/schema.js";
import { getEnv } from "../env.js";
import { hashPassword } from "./passwords.js";

export type IntelligenceAdmin = typeof intelligenceAdmins.$inferSelect;

export function intelligenceAdminEmail(): string {
  return getEnv().INTELLIGENCE_ADMIN_EMAIL.trim().toLowerCase();
}

/**
 * Provision the single Intelligence administrator on first use.
 * The initial password comes ONLY from the INTELLIGENCE_INITIAL_PASSWORD
 * deployment secret; if it is unset and no admin exists, Intelligence login
 * reports "not configured". The admin is forced to change the password and
 * enrol TOTP 2FA before any dashboard data is accessible.
 */
export async function ensureIntelligenceAdmin(): Promise<IntelligenceAdmin | null> {
  const email = intelligenceAdminEmail();
  const db = getDb();
  const [existing] = await db
    .select()
    .from(intelligenceAdmins)
    .where(eq(intelligenceAdmins.email, email))
    .limit(1);
  if (existing) return existing;

  const initialPassword = getEnv().INTELLIGENCE_INITIAL_PASSWORD;
  if (!initialPassword) return null;

  const [created] = await db
    .insert(intelligenceAdmins)
    .values({
      email,
      passwordHash: await hashPassword(initialPassword),
      mustChangePassword: true,
      mfaEnabled: false,
    })
    .returning()
    .catch(() => []);
  // A concurrent first-login may have created it; fall back to a fresh read.
  if (created) return created;
  const [row] = await db
    .select()
    .from(intelligenceAdmins)
    .where(eq(intelligenceAdmins.email, email))
    .limit(1);
  return row ?? null;
}

export async function logIntelligenceAudit(
  adminId: string | null,
  action: string,
  req?: Request,
  metadata?: Record<string, unknown>,
): Promise<void> {
  try {
    await getDb().insert(intelligenceAuditLogs).values({
      adminId,
      action,
      ipAddress: req?.ip ?? null,
      userAgent: req?.headers["user-agent"] ?? null,
      metadata: metadata ?? null,
    });
  } catch {
    // Audit failures must never break the underlying admin action's response,
    // but they are visible in server logs.
    console.error("[rebench] failed to write intelligence audit log", action);
  }
}

/** Retention policy: Intelligence audit records are kept for one year. */
export async function purgeExpiredIntelligenceAudit(retentionDays = 365): Promise<void> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  await getDb()
    .delete(intelligenceAuditLogs)
    .where(lt(intelligenceAuditLogs.createdAt, cutoff));
}
