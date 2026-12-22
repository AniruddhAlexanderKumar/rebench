import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { sessions, users } from "../db/schema.js";
import { getEnv } from "../env.js";
import { hashToken } from "../lib/tokens.js";
import { unauthorized, forbidden } from "../lib/errors.js";
import { can, type Permission } from "./permissions.js";

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function sessionCookieOptions(): {
  httpOnly: boolean;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
} {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: env.COOKIE_SECURE || env.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

export async function createSession(params: {
  userId: string;
  organisationId: string;
  req: Request;
  token: string;
}): Promise<void> {
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await getDb().insert(sessions).values({
    userId: params.userId,
    organisationId: params.organisationId,
    tokenHash: hashToken(params.token),
    expiresAt: expires,
    ipAddress: params.req.ip ?? null,
    userAgent: params.req.headers["user-agent"] ?? null,
  });
}

export async function destroySession(req: Request): Promise<void> {
  const token = parseCookies(req)[getEnv().SESSION_COOKIE_NAME];
  if (token) {
    await getDb()
      .delete(sessions)
      .where(eq(sessions.tokenHash, hashToken(token)));
  }
}

/** Resolve the session cookie to an authenticated user+organisation context. */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = parseCookies(req)[getEnv().SESSION_COOKIE_NAME];
    if (!token) throw unauthorized();
    const rows = await getDb()
      .select({
        sessionId: sessions.id,
        expiresAt: sessions.expiresAt,
        userId: users.id,
        organisationId: users.organisationId,
        email: users.email,
        name: users.name,
        role: users.role,
        emailVerifiedAt: users.emailVerifiedAt,
        disabledAt: users.disabledAt,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(eq(sessions.tokenHash, hashToken(token)))
      .limit(1);
    const row = rows[0];
    if (!row || row.expiresAt.getTime() < Date.now() || row.disabledAt) {
      throw unauthorized("Session expired or invalid");
    }
    req.sessionId = row.sessionId;
    req.auth = {
      userId: row.userId,
      organisationId: row.organisationId,
      email: row.email,
      name: row.name,
      role: row.role,
      emailVerified: Boolean(row.emailVerifiedAt),
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) return next(unauthorized());
    if (!can(req.auth.role, permission)) {
      return next(forbidden(`Role "${req.auth.role}" cannot perform "${permission}"`));
    }
    next();
  };
}
