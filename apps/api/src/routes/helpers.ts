import { and, count, eq, gte, isNull } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { getDb, type Db } from "../db/client.js";
import { organisations, users, repairTickets } from "../db/schema.js";
import { effectivePlan } from "../billing/plans.js";
import { notFound, planLimit } from "../lib/errors.js";

export type OrgRow = typeof organisations.$inferSelect;

export async function getOrgRow(
  executor: Db | Parameters<Parameters<Db["transaction"]>[0]>[0],
  organisationId: string,
): Promise<OrgRow> {
  const rows = await executor
    .select()
    .from(organisations)
    .where(eq(organisations.id, organisationId))
    .limit(1);
  if (!rows[0]) throw notFound("Organisation not found");
  return rows[0];
}

/** Lock the organisation row inside a transaction and bump a document counter. */
export async function nextDocumentNumber(
  tx: Parameters<Parameters<Db["transaction"]>[0]>[0],
  organisationId: string,
  kind: "ticket" | "quote" | "invoice",
): Promise<string> {
  const prefix = kind === "ticket" ? "RB" : kind === "quote" ? "QT" : "INV";
  const column = kind === "ticket" ? "ticket_seq" : kind === "quote" ? "quote_seq" : "invoice_seq";
  const rows = await tx.execute(
    sql`UPDATE organisations SET ${sql.raw(column)} = ${sql.raw(column)} + 1, updated_at = now()
        WHERE id = ${organisationId} RETURNING ${sql.raw(column)} AS seq`,
  );
  const seq = Number((rows as unknown as { rows: Array<{ seq: number }> }).rows?.[0]?.seq ?? 0);
  return `${prefix}-${String(seq).padStart(4, "0")}`;
}

export function monthStart(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

export async function ticketsCreatedThisMonth(organisationId: string): Promise<number> {
  const rows = await getDb()
    .select({ value: count() })
    .from(repairTickets)
    .where(
      and(
        eq(repairTickets.organisationId, organisationId),
        isNull(repairTickets.deletedAt),
        gte(repairTickets.createdAt, monthStart()),
      ),
    );
  return Number(rows[0]?.value ?? 0);
}

export function assertTicketWithinLimit(org: OrgRow, alreadyCreatedThisMonth: number): void {
  const plan = effectivePlan(org);
  if (plan.ticketsPerMonth !== null && alreadyCreatedThisMonth >= plan.ticketsPerMonth) {
    throw planLimit(
      `Plan limit reached: your ${plan.name} plan allows ${plan.ticketsPerMonth} repair tickets per month. Upgrade to create more.`,
    );
  }
}

export async function activeEmployeeCount(organisationId: string): Promise<number> {
  const rows = await getDb()
    .select({ value: count() })
    .from(users)
    .where(and(eq(users.organisationId, organisationId), isNull(users.disabledAt)));
  return Number(rows[0]?.value ?? 0);
}

export function assertEmployeeWithinLimit(org: OrgRow, currentActive: number): void {
  const plan = effectivePlan(org);
  if (plan.maxEmployees !== null && currentActive >= plan.maxEmployees) {
    throw planLimit(
      `Plan limit reached: your ${plan.name} plan allows ${plan.maxEmployees} employee(s). Upgrade to add more.`,
    );
  }
}

export async function assertInventoryWithinLimit(org: OrgRow): Promise<void> {
  const plan = effectivePlan(org);
  if (plan.maxInventoryItems === null) return;
  const { inventoryItems } = await import("../db/schema.js");
  const rows = await getDb()
    .select({ value: count() })
    .from(inventoryItems)
    .where(
      and(eq(inventoryItems.organisationId, org.id), isNull(inventoryItems.deletedAt)),
    );
  if (Number(rows[0]?.value ?? 0) >= plan.maxInventoryItems) {
    throw planLimit(
      `Plan limit reached: your ${plan.name} plan allows ${plan.maxInventoryItems} inventory items. Upgrade for unlimited inventory.`,
    );
  }
}
