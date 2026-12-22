import type { Role } from "@rebench/shared";

/**
 * UI-side mirror of the server permission matrix (apps/api/src/middleware/permissions.ts).
 * Used ONLY to hide irrelevant controls — the API enforces every rule server-side
 * and returns 403s, which the UI surfaces.
 */
const MATRIX: Record<Role, string[]> = {
  owner: ["*"],
  manager: [
    "ticket:create", "ticket:read", "ticket:update", "ticket:status", "ticket:parts",
    "ticket:notes", "ticket:photos", "ticket:tracking",
    "customer:create", "customer:read", "customer:update",
    "device:create", "device:read", "device:update",
    "inventory:read", "inventory:create", "inventory:update", "inventory:adjust", "supplier:manage",
    "quote:create", "quote:read", "quote:update", "quote:send", "quote:approve", "quote:convert",
    "invoice:create", "invoice:read", "invoice:update", "invoice:issue", "invoice:pdf",
    "payment:create", "payment:read", "payment:refund",
    "report:basic", "report:advanced", "org:settings", "employee:invite", "audit:read",
  ],
  technician: [
    "ticket:create", "ticket:read", "ticket:update", "ticket:status", "ticket:parts",
    "ticket:notes", "ticket:photos",
    "customer:create", "customer:read", "customer:update",
    "device:create", "device:read", "device:update",
    "inventory:read",
    "quote:create", "quote:read", "quote:update",
    "invoice:read", "invoice:pdf", "report:basic",
  ],
  receptionist: [
    "ticket:create", "ticket:read", "ticket:update", "ticket:status", "ticket:tracking",
    "customer:create", "customer:read", "customer:update",
    "device:create", "device:read", "device:update",
    "inventory:read", "quote:read",
    "invoice:read", "invoice:pdf",
    "payment:create", "payment:read", "report:basic",
  ],
};

export function roleCan(role: Role | undefined, permission: string): boolean {
  if (!role) return false;
  const perms = MATRIX[role];
  return perms.includes("*") || perms.includes(permission);
}
