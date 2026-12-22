/**
 * Client for the private Rebench Intelligence API.
 * Uses its own cookie (rebench_intel_session) — completely separate from
 * tenant staff sessions. Never call these endpoints with a normal account.
 */

export interface IntelAdmin {
  email: string;
  mustChangePassword: boolean;
  ready: boolean;
  lastLoginAt?: string | null;
}

// Loose-by-design: the dashboard renders whatever genuine aggregates the
// server returns, with empty/suppressed states when data is insufficient.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type IntelStats = any;

async function intelFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/intelligence${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    throw new Error(data.error?.message ?? `Intelligence request failed (${res.status})`);
  }
  return data as T;
}

export function intelMe(): Promise<{ admin: IntelAdmin }> {
  return intelFetch("/me");
}

export function intelLogin(email: string, password: string): Promise<{ admin: IntelAdmin }> {
  return intelFetch("/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export function intelForgotPassword(email: string): Promise<{ ok: boolean; message: string }> {
  return intelFetch("/forgot-password", { method: "POST", body: JSON.stringify({ email }) });
}

export function intelResetPassword(token: string, newPassword: string): Promise<{ ok: boolean }> {
  return intelFetch("/reset-password", { method: "POST", body: JSON.stringify({ token, newPassword }) });
}

export function intelLogout(): Promise<{ ok: boolean }> {
  return intelFetch("/logout", { method: "POST", body: JSON.stringify({}) });
}

export function intelChangePassword(currentPassword: string, newPassword: string): Promise<{ admin: IntelAdmin }> {
  return intelFetch("/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
}

export function intelDashboard(from: string, to: string): Promise<IntelStats> {
  return intelFetch(`/dashboard?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
}

export function intelAuditLogs(limit = 50): Promise<{ auditLogs: Array<{ id: string; action: string; ipAddress?: string | null; createdAt: string }> }> {
  return intelFetch(`/audit-logs?limit=${limit}`);
}

export async function intelExport(format: "csv" | "xlsx", report: string, from: string, to: string): Promise<Blob> {
  const res = await fetch(
    `/api/intelligence/export?format=${format}&report=${encodeURIComponent(report)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? `Export failed (${res.status})`);
  }
  return res.blob();
}
