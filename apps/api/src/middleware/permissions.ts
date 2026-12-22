import type { Role } from "@rebench/shared";

/**
 * Role-based permissions. Enforced server-side on every route.
 *  - owner:       everything (incl. employees, billing, org settings, export/delete)
 *  - manager:     operations + reports; no employees/billing
 *  - technician:  workshop work — tickets, parts, quotes drafting, stock-on-ticket
 *  - receptionist: front desk — intake, customers, payments, handovers
 */
export const PERMISSIONS = [
  "ticket:create",
  "ticket:read",
  "ticket:update",
  "ticket:status",
  "ticket:parts",
  "ticket:notes",
  "ticket:photos",
  "ticket:tracking",
  "customer:create",
  "customer:read",
  "customer:update",
  "customer:delete",
  "device:create",
  "device:read",
  "device:update",
  "inventory:read",
  "inventory:create",
  "inventory:update",
  "inventory:adjust",
  "supplier:manage",
  "quote:create",
  "quote:read",
  "quote:update",
  "quote:send",
  "quote:approve",
  "quote:convert",
  "invoice:create",
  "invoice:read",
  "invoice:update",
  "invoice:issue",
  "invoice:pdf",
  "payment:create",
  "payment:read",
  "payment:refund",
  "report:basic",
  "report:advanced",
  "employee:manage",
  "employee:invite",
  "org:settings",
  "org:billing",
  "org:export",
  "org:delete",
  "branch:manage",
  "audit:read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const OWNER: Permission[] = [...PERMISSIONS];

const MANAGER: Permission[] = [
  "ticket:create", "ticket:read", "ticket:update", "ticket:status", "ticket:parts",
  "ticket:notes", "ticket:photos", "ticket:tracking",
  "customer:create", "customer:read", "customer:update",
  "device:create", "device:read", "device:update",
  "inventory:read", "inventory:create", "inventory:update", "inventory:adjust",
  "supplier:manage",
  "quote:create", "quote:read", "quote:update", "quote:send", "quote:approve", "quote:convert",
  "invoice:create", "invoice:read", "invoice:update", "invoice:issue", "invoice:pdf",
  "payment:create", "payment:read", "payment:refund",
  "report:basic", "report:advanced",
  "org:settings",
  "employee:invite",
  "audit:read",
];

const TECHNICIAN: Permission[] = [
  "ticket:create", "ticket:read", "ticket:update", "ticket:status", "ticket:parts",
  "ticket:notes", "ticket:photos",
  "customer:create", "customer:read", "customer:update",
  "device:create", "device:read", "device:update",
  "inventory:read",
  "quote:create", "quote:read", "quote:update",
  "invoice:read", "invoice:pdf",
  "report:basic",
];

const RECEPTIONIST: Permission[] = [
  "ticket:create", "ticket:read", "ticket:update", "ticket:status", "ticket:tracking",
  "customer:create", "customer:read", "customer:update",
  "device:create", "device:read", "device:update",
  "inventory:read",
  "quote:read",
  "invoice:read", "invoice:pdf",
  "payment:create", "payment:read",
  "report:basic",
];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: OWNER,
  manager: MANAGER,
  technician: TECHNICIAN,
  receptionist: RECEPTIONIST,
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
