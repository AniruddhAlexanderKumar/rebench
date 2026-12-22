import { getDb } from "../db/client.js";
import { auditLogs } from "../db/schema.js";

export async function logAudit(params: {
  organisationId: string;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}): Promise<void> {
  try {
    await getDb().insert(auditLogs).values({
      organisationId: params.organisationId,
      userId: params.userId ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      metadata: params.metadata ?? {},
      ipAddress: params.ipAddress ?? null,
    });
  } catch (err) {
    // Audit failure must never break the primary operation, but must be visible.
    console.error("[rebench] audit log failed", params.action, err);
  }
}
