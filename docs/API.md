# Rebench API

Base URL: `http://localhost:4000` locally. All responses are JSON unless noted (PDFs, photo downloads, export).
Errors: `{ "error": { "code": string, "message": string, "details"?: unknown } }` with proper HTTP status
(400 validation-shape errors from Zod are `422 validation_error` with per-field details; plan limits are
`403 plan_limit`; conflicts/stock issues are `409 conflict` / `409 invalid_transition`).

Authentication: `rebench_session` httpOnly cookie (set by register/login/accept-invite).
All `/api/*` routes except auth entry points, `GET /api/billing/plans`, the Razorpay webhook and
`/api/public/*` require a valid session belonging to an organisation.

## Health

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/health` | – | `{ ok, database }` |

## Auth & account

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/auth/register` | – | Create organisation + owner; starts session. Body: businessName, ownerName, email, password (≥8), phone? |
| POST | `/api/auth/login` | – | Email + password → session cookie |
| POST | `/api/auth/logout` | cookie | Destroy session |
| GET | `/api/auth/me` | user | User, organisation, current effective plan, usage counters |
| POST | `/api/auth/verify-email` | – | `{token}` single-use |
| POST | `/api/auth/recover-password` | – | `{email, code, newPassword}`; single-use offline recovery code, rate-limited, revokes all sessions |
| POST | `/api/auth/recovery-codes/regenerate` | session + current password | Returns 10 one-time codes; replaces existing codes |
| POST | `/api/auth/invite-info` | – | Preview an employee invitation by token |
| POST | `/api/auth/accept-invite` | – | `{token, name, password, phone?}` joins the organisation (plan seat enforced) |

## Customers & devices

| Method | Path | Permission | Description |
|---|---|---|---|
| GET/POST | `/api/customers` | customer:read / create | List (search `?q=`) / create |
| GET/PATCH/DELETE | `/api/customers/:id` | read / update / delete(owner) | Soft delete |
| GET | `/api/customers/:id/profile` | customer:read | Devices, tickets, quotes, invoices, outstanding, warranties, repeat devices |
| GET/POST | `/api/devices` | device:read / create | List (`?customerId=`, `?q=`) |
| GET/PATCH | `/api/devices/:id` | device:read / update | Includes device repair history |

## Repair tickets

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/api/tickets` | ticket:read | Filters: `status`, `technicianId`, `priority`, `customerId`, `q`; `limit/offset` |
| POST | `/api/tickets` | ticket:create | `customerId+deviceId` **or** `newCustomer+newDevice`; plan monthly limit enforced; returns `warrantyRepeat` when the device has an in-warranty completed repair |
| GET | `/api/tickets/:id` | ticket:read | Ticket + customer/device/technician, history, notes, photos, parts, quotes, invoices, device history |
| PATCH | `/api/tickets/:id` | ticket:update | Priority, technician, estimates, internal labour cost (owner/manager), warranty months |
| POST | `/api/tickets/:id/status` | ticket:status | `{status, notes?}` — validated transition graph; cancellation returns applied parts to stock; completion sets warranty expiry; emits notifications |
| POST | `/api/tickets/:id/notes` | ticket:notes | Internal note (never customer-visible) |
| POST | `/api/tickets/:id/parts` | ticket:parts | `{inventoryItemId, qty, idempotencyKey?}` — transactional stock deduction; 409 if insufficient |
| POST | `/api/tickets/:id/parts/:partId/return` | ticket:parts | Return part to stock |
| POST | `/api/tickets/:id/photos` | ticket:photos | Multipart `photo` (JPEG/PNG/WebP ≤5MB) + optional `caption` |
| GET | `/api/tickets/:id/photos/:photoId/download` | ticket:read | Binary photo |
| POST/DELETE | `/api/tickets/:id/tracking-token` | ticket:tracking | Create (returns the secret token **once**) / revoke customer tracking link |

Status machine: Received → Awaiting Diagnosis → Diagnosing → Awaiting Customer Approval /
Awaiting Parts → Repair in Progress → Quality Check → Ready for Collection → Completed;
Cancelled from any non-terminal state (owner/manager only). Receptionists may only move
Received → Awaiting Diagnosis and Ready for Collection → Completed (enforced server-side).

## Inventory

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/api/inventory/items` | inventory:read | Search `q` (name/SKU/barcode/category), `category`, `lowStock=1` |
| POST | `/api/inventory/items` | inventory:create | Free-plan SKU cap enforced; opening stock movement when quantity > 0 |
| GET/PATCH/DELETE | `/api/inventory/items/:id` | read/update | Detail includes movement history; delete is soft |
| POST | `/api/inventory/items/:id/adjustments` | inventory:adjust | `{delta, reason}` — cannot take stock below zero |
| GET | `/api/inventory/low-stock` | inventory:read | Items at/below minimum with suggested reorder quantities |
| GET/POST/PATCH/DELETE | `/api/inventory/suppliers[/:id]` | read / supplier:manage | Supplier CRUD (soft delete) |

## Quotations

| Method | Path | Permission | Description |
|---|---|---|---|
| GET/POST | `/api/quotations` | quote:read/create | Create computes totals server-side from lines + discount + taxRateBps |
| GET/PATCH | `/api/quotations/:id` | quote:read/update | PATCH only in draft/rejected; replaces lines, recomputes totals |
| POST | `/api/quotations/:id/send` | quote:send | Draft/rejected → sent (+ email notification) |
| POST | `/api/quotations/:id/approve` | quote:approve | Staff-recorded explicit approval `{method, approvedByName}` |
| POST | `/api/quotations/:id/reject` | quote:approve | `{reason?}` |
| POST | `/api/quotations/:id/revise` | quote:update | New draft revision copying lines; previous sent/approved/rejected/expired quote becomes superseded |
| POST | `/api/quotations/:id/convert-to-invoice` | quote:convert | Approved only → issued invoice |
| GET | `/api/quotations/:id/pdf` | quote:read | PDF binary |

## Invoices & payments

| Method | Path | Permission | Description |
|---|---|---|---|
| GET/POST | `/api/invoices` | invoice:read/create | Totals computed server-side; `issueImmediately` optional |
| GET | `/api/invoices/:id` | invoice:read | Lines + payments; overdue status refreshed lazily |
| POST | `/api/invoices/:id/issue` | invoice:issue | Draft → issued |
| POST | `/api/invoices/:id/void` | invoice:update | Only with zero payments |
| POST | `/api/invoices/:id/payments` | payment:create | `{amountCents, method, reference?}` — partial allowed, overpayment rejected 400 |
| POST | `/api/invoices/:id/refunds` | payment:refund | `{amountCents, method, reason}` — capped at amount paid |
| GET | `/api/invoices/:id/pdf` | invoice:pdf | PDF binary |
| GET | `/api/payments` | payment:read | Org-wide payments feed (with invoice + customer) |

## Dashboard & reports

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/api/dashboard?from=&to=` | report:basic | Active/completed tickets, pending quotes, outstanding, revenue, avg turnaround, low stock, workload, by-status, revenue-by-day; profitability included only on advanced plans |
| GET | `/api/dashboard/profitability?from=&to=` | report:advanced + plan | Per-job gross profit (invoice − parts cost − internal labour); `403 plan_limit` on Free |

## Employees & organisation

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/api/employees` | employee:manage (owner) | Users + pending invites |
| GET | `/api/employees/assignable` | ticket:read | Minimal staff list for assignment dropdowns |
| POST | `/api/employees/invite` | employee:invite (owner/manager) | `{email, role}` — returns a one-time copyable URL; expires after 24 hours |
| POST | `/api/employees/invites/:id/revoke` | employee:manage (owner) | Revokes a pending invitation |
| PATCH | `/api/employees/:id/role` | employee:manage | Last-owner protection |
| POST | `/api/employees/:id/disable|enable` | employee:manage | Disable revokes sessions |
| GET/PATCH | `/api/organisation/settings` | org:settings | Business profile + tax default |
| GET/POST/PATCH/DELETE | `/api/organisation/branches[/:id]` | ticket:read / branch:manage | Extra branches require Business plan |
| GET | `/api/organisation/export` | org:export (owner) | Full workspace JSON export (no password hashes) |
| POST | `/api/organisation/delete-request` | org:delete (owner) | Records a deletion request |
| GET | `/api/organisation/audit-logs` | audit:read | Recent audit events |

## Billing (Razorpay)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/billing/plans` | – | Server-configured plans & limits (frontend must use this) |
| GET | `/api/billing/subscription` | owner | Current plan, status, period, usage |
| POST | `/api/billing/subscriptions` | owner | Create Razorpay subscription → `{subscriptionId, shortUrl}` |
| POST | `/api/billing/verify` | owner | Server-side verification against Razorpay API |
| POST | `/api/billing/cancel` | owner | Cancel at cycle end (provider-side when configured) |
| POST | `/api/billing/dev-activate` | owner | **Dev/demo only**, env-gated (`ALLOW_DEV_PLAN_ACTIVATION=true` and no Razorpay keys) |
| GET | `/api/billing/history` | owner | Subscription payments + billing events |
| POST | `/api/billing/webhook` | Razorpay | Raw-body HMAC-SHA256 signature (`x-razorpay-signature`), idempotent via `x-razorpay-event-id` |

See docs/BILLING.md for the full Razorpay test-mode runbook.

## Public customer tracking

| Method | Path | Description |
|---|---|---|
| GET | `/api/public/tickets/:token` | Sanitised repair view (404 for invalid/expired/revoked tokens) |
| POST | `/api/public/tickets/:token/quotations/:quoteId/approve` | Customer approval via tracking link `{approvedByName}` |
| POST | `/api/public/tickets/:token/quotations/:quoteId/reject` | Customer rejection `{reason?}` |
| GET | `/api/public/tickets/:token/invoices/:invoiceId/pdf` | Invoice PDF for that repair only |

## Notifications

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/api/notifications` | ticket:read | Record of emails sent/skipped for the organisation |

## Organisation analytics preferences

| Method | Path | Permission | Description |
|---|---|---|---|
| PATCH | `/api/organisation/settings` | org:settings | Accepts `analyticsOptIn` (boolean) — consent for anonymised industry benchmarking; timestamps recorded server-side |
| POST | `/api/organisation/analytics/withdraw` | org:settings | Withdraw consent; organisation excluded from all future aggregates immediately |

## Rebench Intelligence (private — dedicated admin auth, not tenant sessions)

Base: `/api/intelligence`. Cookie: `rebench_intel_session` (8 h full sessions).
Data endpoints require the initial password to have been changed. Password-only auth
(no 2FA). See docs/INTELLIGENCE.md.

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/login` | – (rate-limited + lockout) | `{email,password}` → full session |
| POST | `/recovery-codes/regenerate` | authenticated admin + current password | Returns 10 one-time codes; separate Intelligence code store |
| POST | `/recover-password` | authenticated admin + current password | Privileged password recovery; revokes every Intelligence session and audits the action |
| POST | `/logout` | intelligence | Destroy session |
| GET | `/me` | intelligence | Admin flags (`mustChangePassword`, `ready`) |
| POST | `/change-password` | intelligence | `{currentPassword, newPassword}` (≥12 chars); revokes other sessions |
| GET | `/dashboard?from=&to=` | intelligence (ready) | Aggregated platform/commercial/industry/product stats + trends + previous-period comparison |
| GET | `/audit-logs?limit=` | intelligence (ready) | Administrator audit trail |
| GET | `/export?format=csv\|xlsx&report=full\|platform\|commercial\|industry\|product&from=&to=` | intelligence (ready) | Aggregated export (no identifiers; small groups suppressed); audit-logged |
