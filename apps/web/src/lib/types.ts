import type { PlanId, PlanInfo, Role, TicketStatus } from "@rebench/shared";

export interface User { id: string; email: string; name: string; phone?: string | null; role: Role; organisationId: string; emailVerified: boolean; createdAt: string }
export interface Organisation { id: string; name: string; email: string; phone?: string | null; address?: string | null; gstin?: string | null; currency: string; taxRateBps: number; plan: PlanId; planStatus: string; currentPeriodEnd?: string | null; cancelAtPeriodEnd: boolean }
export interface MeResponse { user: User; organisation: Organisation; usage: { employees: number; ticketsThisMonth: number }; plan: PlanInfo }
export interface Customer { id: string; name: string; phone?: string | null; email?: string | null; address?: string | null; gstin?: string | null; notes?: string | null; createdAt: string }
export interface Device { id: string; customerId: string; type: string; manufacturer?: string | null; model?: string | null; serialNumber?: string | null; conditionNotes?: string | null; createdAt: string; customer?: { id: string; name: string; phone?: string | null } }
export interface Ticket {
  id: string; number: string; status: TicketStatus; priority: string;
  reportedProblem: string; conditionNotes?: string | null;
  estimatedCostCents?: number | null; estimatedCompletionAt?: string | null;
  internalLabourCostCents: number; warrantyMonths: number; warrantyExpiresAt?: string | null;
  completedAt?: string | null; cancelledAt?: string | null;
  customerId: string; deviceId: string; assignedTechnicianId?: string | null;
  createdAt: string; updatedAt: string;
  customer?: { id: string; name: string; phone?: string | null; email?: string | null };
  device?: { id: string; type: string; manufacturer?: string | null; model?: string | null; serialNumber?: string | null };
  technician?: { id: string; name: string } | null;
}
export interface TicketDetail {
  ticket: Ticket; customer: Customer | null; device: Device | null;
  technician: { id: string; name: string; role: string } | null;
  history: Array<{ id: string; fromStatus?: TicketStatus | null; toStatus: TicketStatus; notes?: string | null; changedById?: string | null; createdAt: string }>;
  notes: Array<{ id: string; body: string; authorId?: string | null; createdAt: string }>;
  photos: Array<{ id: string; fileName: string; mimeType: string; caption?: string | null; createdAt: string }>;
  parts: TicketPart[];
  quotations: Quotation[]; invoices: Invoice[];
  deviceHistory: Ticket[];
  warrantyRepeat: { previousTicketNumber: string; warrantyExpiresAt: string } | null;
  hasTrackingToken: boolean; trackingExpiresAt?: string | null;
}
export interface TicketPart { id: string; inventoryItemId: string; itemNameSnapshot: string; skuSnapshot?: string | null; qty: number; unitCostCents: number; unitPriceCents: number; status: string; createdAt: string }
export interface InventoryItem { id: string; name: string; sku?: string | null; category?: string | null; barcode?: string | null; quantity: number; minStock: number; costPriceCents: number; sellingPriceCents: number; supplierId?: string | null; location?: string | null; notes?: string | null; lowStock?: boolean; suggestedReorderQty?: number }
export interface Supplier { id: string; name: string; contactName?: string | null; email?: string | null; phone?: string | null; address?: string | null; notes?: string | null }
export interface DocLine { id?: string; kind: string; description: string; qty: number; unitPriceCents: number; costPriceCents?: number; inventoryItemId?: string | null; sortOrder?: number }
export interface Quotation {
  id: string; number: string; status: string; ticketId?: string | null; customerId: string;
  revisionNumber: number; validUntil?: string | null;
  subtotalCents: number; discountCents: number; taxRateBps: number; taxCents: number; totalCents: number;
  notes?: string | null; approvedAt?: string | null; approvedMethod?: string | null; approvedByName?: string | null;
  createdAt: string; lines?: DocLine[];
}
export interface Invoice {
  id: string; number: string; status: string; ticketId?: string | null; quotationId?: string | null; customerId: string;
  subtotalCents: number; discountCents: number; taxRateBps: number; taxCents: number; totalCents: number; amountPaidCents: number;
  notes?: string | null; issuedAt?: string | null; dueAt?: string | null; createdAt: string;
  lines?: DocLine[]; payments?: Payment[];
}
export interface Payment { id: string; invoiceId: string; type: string; method: string; amountCents: number; status: string; reference?: string | null; notes?: string | null; paidAt: string; invoice?: { number: string }; customer?: { name: string } }
export interface Employee extends User { disabledAt?: string | null }
export interface Branch { id: string; name: string; address?: string | null; isDefault: boolean }
