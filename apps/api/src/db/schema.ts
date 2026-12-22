import {
  boolean,
  integer,
  type AnyPgColumn,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  index,
} from "drizzle-orm/pg-core";

/**
 * Rebench database schema (PostgreSQL via Drizzle).
 * Conventions:
 *  - Every tenant-owned row carries organisation_id; API queries always scope by it.
 *  - Money is integer paise (cents). Tax rates are basis points (1800 = 18%).
 *  - Soft deletion via deleted_at where present.
 */

export const roleEnum = pgEnum("role", ["owner", "manager", "technician", "receptionist"]);
export const planEnum = pgEnum("plan", ["free", "pro", "business"]);
export const planStatusEnum = pgEnum("plan_status", [
  "active",
  "trialing",
  "past_due",
  "cancelled",
  "incomplete",
]);
export const ticketStatusEnum = pgEnum("ticket_status", [
  "received",
  "awaiting_diagnosis",
  "diagnosing",
  "awaiting_customer_approval",
  "awaiting_parts",
  "repair_in_progress",
  "quality_check",
  "ready_for_collection",
  "completed",
  "cancelled",
]);
export const priorityEnum = pgEnum("ticket_priority", ["low", "normal", "high", "urgent"]);
export const quoteStatusEnum = pgEnum("quote_status", [
  "draft",
  "sent",
  "approved",
  "rejected",
  "expired",
  "converted",
  "superseded",
]);
export const invoiceStatusEnum = pgEnum("invoice_status", [
  "draft",
  "issued",
  "partially_paid",
  "paid",
  "overdue",
  "void",
  "refunded",
]);
export const paymentTypeEnum = pgEnum("payment_type", ["payment", "refund"]);
export const paymentStatusEnum = pgEnum("payment_status", [
  "completed",
  "pending",
  "failed",
  "refunded",
]);
export const paymentMethodEnum = pgEnum("payment_method", [
  "cash",
  "card",
  "upi",
  "bank_transfer",
  "razorpay",
  "other",
]);
export const lineKindEnum = pgEnum("line_kind", ["labour", "part", "service", "fee"]);
export const movementTypeEnum = pgEnum("movement_type", [
  "opening_stock",
  "purchase",
  "adjustment",
  "used_on_ticket",
  "returned_to_stock",
  "write_off",
]);
export const partStatusEnum = pgEnum("ticket_part_status", ["applied", "returned"]);
export const tokenPurposeEnum = pgEnum("token_purpose", [
  "verify_email",
  "password_reset",
  "invite",
]);
export const notificationChannelEnum = pgEnum("notification_channel", [
  "email",
  "sms",
  "whatsapp",
]);
export const notificationStatusEnum = pgEnum("notification_status", [
  "queued",
  "sent",
  "failed",
  "skipped",
]);

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

// ── Organisations & users ────────────────────────────────────────────────────
export const organisations = pgTable("organisations", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  address: text("address"),
  gstin: text("gstin"),
  currency: text("currency").notNull().default("INR"),
  /** Default tax rate (bps) applied to new quotes/invoices. NOT a GST-compliance claim. */
  taxRateBps: integer("tax_rate_bps").notNull().default(1800),
  plan: planEnum("plan").notNull().default("free"),
  planStatus: planStatusEnum("plan_status").notNull().default("active"),
  razorpayCustomerId: text("razorpay_customer_id"),
  razorpaySubscriptionId: text("razorpay_subscription_id"),
  currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  // Per-organisation document counters (incremented inside transactions)
  ticketSeq: integer("ticket_seq").notNull().default(0),
  quoteSeq: integer("quote_seq").notNull().default(0),
  invoiceSeq: integer("invoice_seq").notNull().default(0),
  deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
  /**
   * Privacy-preserving analytics consent. Industry benchmarking aggregates in
   * Rebench Intelligence only include organisations that explicitly opt in.
   * Opting out takes effect immediately because aggregates are recomputed live.
   */
  analyticsOptIn: boolean("analytics_opt_in").notNull().default(false),
  analyticsOptedInAt: timestamp("analytics_opted_in_at", { withTimezone: true }),
  analyticsOptedOutAt: timestamp("analytics_opted_out_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const branches = pgTable("branches", {
  id: id(),
  organisationId: uuid("organisation_id")
    .notNull()
    .references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  address: text("address"),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name").notNull(),
    phone: text("phone"),
    passwordHash: text("password_hash").notNull(),
    role: roleEnum("role").notNull().default("technician"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_unique").on(t.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_unique").on(t.tokenHash),
    index("sessions_user_idx").on(t.userId),
  ],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    organisationId: uuid("organisation_id").references(() => organisations.id, {
      onDelete: "cascade",
    }),
    email: text("email").notNull(),
    /** Role granted when an invite token is accepted. */
    role: roleEnum("role"),
    purpose: tokenPurposeEnum("purpose").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("auth_tokens_hash_unique").on(t.tokenHash)],
);

// ── Customers & devices ──────────────────────────────────────────────────────
export const customers = pgTable(
  "customers",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    gstin: text("gstin"),
    notes: text("notes"),
    createdById: uuid("created_by_id").references(() => users.id),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("customers_org_idx").on(t.organisationId), index("customers_org_phone_idx").on(t.organisationId, t.phone)],
);

export const devices = pgTable(
  "devices",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // phone | laptop | tablet | tv | other…
    manufacturer: text("manufacturer"),
    model: text("model"),
    serialNumber: text("serial_number"),
    conditionNotes: text("condition_notes"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("devices_org_idx").on(t.organisationId),
    index("devices_org_serial_idx").on(t.organisationId, t.serialNumber),
    index("devices_customer_idx").on(t.customerId),
  ],
);

// ── Repair tickets ───────────────────────────────────────────────────────────
export const repairTickets = pgTable(
  "repair_tickets",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id").references(() => branches.id),
    number: text("number").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id),
    status: ticketStatusEnum("status").notNull().default("received"),
    priority: priorityEnum("priority").notNull().default("normal"),
    reportedProblem: text("reported_problem").notNull(),
    conditionNotes: text("condition_notes"),
    assignedTechnicianId: uuid("assigned_technician_id").references(() => users.id),
    estimatedCostCents: integer("estimated_cost_cents"),
    estimatedCompletionAt: timestamp("estimated_completion_at", { withTimezone: true }),
    /** Internal labour cost (not charged to customer) used for profitability. */
    internalLabourCostCents: integer("internal_labour_cost_cents").notNull().default(0),
    warrantyMonths: integer("warranty_months").notNull().default(3),
    warrantyExpiresAt: timestamp("warranty_expires_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    // Customer tracking access (hash of the bearer token)
    trackingTokenHash: text("tracking_token_hash"),
    trackingExpiresAt: timestamp("tracking_expires_at", { withTimezone: true }),
    trackingRevokedAt: timestamp("tracking_revoked_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("tickets_org_number_unique").on(t.organisationId, t.number),
    index("tickets_org_status_idx").on(t.organisationId, t.status),
    index("tickets_customer_idx").on(t.customerId),
    index("tickets_device_idx").on(t.deviceId),
    index("tickets_technician_idx").on(t.assignedTechnicianId),
    index("tickets_tracking_hash_idx").on(t.trackingTokenHash),
  ],
);

export const ticketStatusHistory = pgTable(
  "ticket_status_history",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => repairTickets.id, { onDelete: "cascade" }),
    fromStatus: ticketStatusEnum("from_status"),
    toStatus: ticketStatusEnum("to_status").notNull(),
    notes: text("notes"),
    changedById: uuid("changed_by_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("ticket_history_ticket_idx").on(t.ticketId)],
);

export const ticketNotes = pgTable(
  "ticket_notes",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => repairTickets.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorId: uuid("author_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("ticket_notes_ticket_idx").on(t.ticketId)],
);

export const ticketPhotos = pgTable(
  "ticket_photos",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => repairTickets.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    caption: text("caption"),
    uploadedById: uuid("uploaded_by_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("ticket_photos_ticket_idx").on(t.ticketId)],
);

// ── Inventory ────────────────────────────────────────────────────────────────
export const suppliers = pgTable(
  "suppliers",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contactName: text("contact_name"),
    email: text("email"),
    phone: text("phone"),
    address: text("address"),
    notes: text("notes"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("suppliers_org_idx").on(t.organisationId)],
);

export const inventoryItems = pgTable(
  "inventory_items",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sku: text("sku"),
    category: text("category"),
    barcode: text("barcode"),
    quantity: integer("quantity").notNull().default(0),
    minStock: integer("min_stock").notNull().default(0),
    costPriceCents: integer("cost_price_cents").notNull().default(0),
    sellingPriceCents: integer("selling_price_cents").notNull().default(0),
    supplierId: uuid("supplier_id").references(() => suppliers.id),
    location: text("location"),
    notes: text("notes"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("inventory_org_sku_unique").on(t.organisationId, t.sku),
    uniqueIndex("inventory_org_barcode_unique").on(t.organisationId, t.barcode),
    index("inventory_org_idx").on(t.organisationId),
  ],
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    inventoryItemId: uuid("inventory_item_id")
      .notNull()
      .references(() => inventoryItems.id, { onDelete: "cascade" }),
    ticketId: uuid("ticket_id").references(() => repairTickets.id),
    ticketPartId: uuid("ticket_part_id"),
    type: movementTypeEnum("type").notNull(),
    quantityDelta: integer("quantity_delta").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    reason: text("reason"),
    idempotencyKey: text("idempotency_key"),
    performedById: uuid("performed_by_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("movements_item_idx").on(t.inventoryItemId),
    uniqueIndex("movements_idempotency_unique").on(t.organisationId, t.idempotencyKey),
  ],
);

export const ticketParts = pgTable(
  "ticket_parts",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => repairTickets.id, { onDelete: "cascade" }),
    inventoryItemId: uuid("inventory_item_id")
      .notNull()
      .references(() => inventoryItems.id),
    itemNameSnapshot: text("item_name_snapshot").notNull(),
    skuSnapshot: text("sku_snapshot"),
    qty: integer("qty").notNull(),
    unitCostCents: integer("unit_cost_cents").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    status: partStatusEnum("status").notNull().default("applied"),
    appliedById: uuid("applied_by_id").references(() => users.id),
    returnedById: uuid("returned_by_id").references(() => users.id),
    returnedAt: timestamp("returned_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("ticket_parts_ticket_idx").on(t.ticketId)],
);

// ── Quotations ───────────────────────────────────────────────────────────────
export const quotations = pgTable(
  "quotations",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    ticketId: uuid("ticket_id").references(() => repairTickets.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    status: quoteStatusEnum("status").notNull().default("draft"),
    revisionNumber: integer("revision_number").notNull().default(1),
    revisionOfId: uuid("revision_of_id").references((): AnyPgColumn => quotations.id),
    validUntil: timestamp("valid_until", { withTimezone: true }),
    subtotalCents: integer("subtotal_cents").notNull().default(0),
    discountCents: integer("discount_cents").notNull().default(0),
    taxRateBps: integer("tax_rate_bps").notNull().default(1800),
    taxCents: integer("tax_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull().default(0),
    notes: text("notes"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedMethod: text("approved_method"),
    approvedByName: text("approved_by_name"),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("quotes_org_number_unique").on(t.organisationId, t.number),
    index("quotes_org_status_idx").on(t.organisationId, t.status),
    index("quotes_ticket_idx").on(t.ticketId),
  ],
);

export const quotationLines = pgTable(
  "quotation_lines",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    quotationId: uuid("quotation_id")
      .notNull()
      .references(() => quotations.id, { onDelete: "cascade" }),
    kind: lineKindEnum("kind").notNull().default("labour"),
    description: text("description").notNull(),
    qty: integer("qty").notNull().default(1),
    unitPriceCents: integer("unit_price_cents").notNull().default(0),
    costPriceCents: integer("cost_price_cents").notNull().default(0),
    inventoryItemId: uuid("inventory_item_id").references(() => inventoryItems.id),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("quote_lines_quote_idx").on(t.quotationId)],
);

// ── Invoices & payments ──────────────────────────────────────────────────────
export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    ticketId: uuid("ticket_id").references(() => repairTickets.id),
    quotationId: uuid("quotation_id").references(() => quotations.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    status: invoiceStatusEnum("status").notNull().default("draft"),
    subtotalCents: integer("subtotal_cents").notNull().default(0),
    discountCents: integer("discount_cents").notNull().default(0),
    taxRateBps: integer("tax_rate_bps").notNull().default(1800),
    taxCents: integer("tax_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull().default(0),
    amountPaidCents: integer("amount_paid_cents").notNull().default(0),
    notes: text("notes"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("invoices_org_number_unique").on(t.organisationId, t.number),
    index("invoices_org_status_idx").on(t.organisationId, t.status),
    index("invoices_customer_idx").on(t.customerId),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    kind: lineKindEnum("kind").notNull().default("labour"),
    description: text("description").notNull(),
    qty: integer("qty").notNull().default(1),
    unitPriceCents: integer("unit_price_cents").notNull().default(0),
    costPriceCents: integer("cost_price_cents").notNull().default(0),
    inventoryItemId: uuid("inventory_item_id").references(() => inventoryItems.id),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("invoice_lines_invoice_idx").on(t.invoiceId)],
);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    type: paymentTypeEnum("type").notNull().default("payment"),
    method: paymentMethodEnum("method").notNull().default("cash"),
    amountCents: integer("amount_cents").notNull(),
    status: paymentStatusEnum("status").notNull().default("completed"),
    reference: text("reference"),
    razorpayPaymentId: text("razorpay_payment_id"),
    notes: text("notes"),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
    recordedById: uuid("recorded_by_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("payments_invoice_idx").on(t.invoiceId),
    index("payments_org_paid_idx").on(t.organisationId, t.paidAt),
  ],
);

// ── Notifications, audit, billing ────────────────────────────────────────────
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    ticketId: uuid("ticket_id").references(() => repairTickets.id),
    channel: notificationChannelEnum("channel").notNull().default("email"),
    type: text("type").notNull(),
    recipient: text("recipient").notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    status: notificationStatusEnum("status").notNull().default("queued"),
    error: text("error"),
    providerMessageId: text("provider_message_id"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_org_idx").on(t.organisationId)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    organisationId: uuid("organisation_id").notNull(),
    userId: uuid("user_id").references(() => users.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    metadata: jsonb("metadata"),
    ipAddress: text("ip_address"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_org_idx").on(t.organisationId), index("audit_created_idx").on(t.createdAt)],
);

export const billingEvents = pgTable(
  "billing_events",
  {
    id: id(),
    provider: text("provider").notNull().default("razorpay"),
    providerEventId: text("provider_event_id").notNull(),
    eventType: text("event_type").notNull(),
    organisationId: uuid("organisation_id").references(() => organisations.id),
    payload: jsonb("payload"),
    status: text("status").notNull().default("received"),
    error: text("error"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("billing_events_provider_event_unique").on(t.provider, t.providerEventId)],
);

export const subscriptionPayments = pgTable(
  "subscription_payments",
  {
    id: id(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    plan: planEnum("plan").notNull(),
    razorpaySubscriptionId: text("razorpay_subscription_id"),
    razorpayPaymentId: text("razorpay_payment_id"),
    amountCents: integer("amount_cents").notNull().default(0),
    currency: text("currency").notNull().default("INR"),
    status: text("status").notNull().default("captured"),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("subscription_payments_org_idx").on(t.organisationId)],
);

// ── Rebench Intelligence (dedicated platform-admin area) ─────────────────────
// Deliberately separate from tenant `users`: a normal Rebench account can
// never authenticate here, and an Intelligence session carries no tenant role.

export const intelligenceAdmins = pgTable(
  "intelligence_admins",
  {
    id: id(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    /** Forced password change after the initial (env-provisioned) login. */
    mustChangePassword: boolean("must_change_password").notNull().default(true),
    /** Retained nullable fields for deployed-schema compatibility; unused by recovery. */
    passwordResetTokenHash: text("password_reset_token_hash"),
    passwordResetExpiresAt: timestamp("password_reset_expires_at", { withTimezone: true }),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("intelligence_admins_email_unique").on(t.email)],
);

export const intelligenceSessions = pgTable(
  "intelligence_sessions",
  {
    id: id(),
    adminId: uuid("admin_id")
      .notNull()
      .references(() => intelligenceAdmins.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("intelligence_sessions_token_hash_unique").on(t.tokenHash),
    index("intelligence_sessions_admin_idx").on(t.adminId),
  ],
);

export const intelligenceAuditLogs = pgTable(
  "intelligence_audit_logs",
  {
    id: id(),
    /** Nullable so failed logins for unknown addresses can still be recorded. */
    adminId: uuid("admin_id").references(() => intelligenceAdmins.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    metadata: jsonb("metadata"),
    createdAt: createdAt(),
  },
  (t) => [index("intelligence_audit_created_idx").on(t.createdAt)],
);

// ── Offline recovery codes (email-free account recovery) ─────────────────────
// Each code is shown to the user exactly once (at registration, invitation
// acceptance, or regeneration from an authenticated session). Only SHA-256
// hashes are stored; every code is single-use. Intelligence codes live in a
// separate table to preserve the strict tenant/admin separation.

export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("recovery_codes_hash_unique").on(t.codeHash),
    index("recovery_codes_user_idx").on(t.userId),
  ],
);

export const intelligenceRecoveryCodes = pgTable(
  "intelligence_recovery_codes",
  {
    id: id(),
    adminId: uuid("admin_id")
      .notNull()
      .references(() => intelligenceAdmins.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("intelligence_recovery_codes_hash_unique").on(t.codeHash),
    index("intelligence_recovery_codes_admin_idx").on(t.adminId),
  ],
);
