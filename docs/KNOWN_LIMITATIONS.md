# Known Limitations & Honest Gaps

Rebench's core was built and end-to-end tested, but the following are **not** production-complete.
They are listed here so nobody overstates what ships. None of them are hidden fakes — where a
feature is absent, the UI says so instead of simulating data.

## Email

- SMTP is supported (nodemailer) but **not configured by default**; without it, all mail is written to
  a dev outbox file (`OUTBOX_DIR/emails.jsonl`) and verification/reset/invite links must be read from there.
  Production deployments must configure SMTP and domain authentication (SPF/DKIM/DMARC).
- Notification delivery is "best effort": a failed SMTP send marks the notification row `failed`
  (check Settings → recent activity / audit). There is no retry queue.

## Messaging channels

- SMS/WhatsApp are intentionally **disabled modules**: the notification code can record
  `skipped` rows for those channels, but no provider (MSG91/Twilio/etc.) is integrated.
  Add a provider inside `apps/api/src/lib/notify.ts` behind the same channel-status pattern.

## Billing

- Razorpay integration is implemented and tested **in test mode only** (webhook HMAC, idempotency,
  server-side verification, plan enforcement). Going live requires the business's own Razorpay
  merchant verification, live plans/keys, and a real transaction test — see docs/BILLING.md.
- `ALLOW_DEV_PLAN_ACTIVATION=true` exists strictly for local demos and must stay off in production.

## Tax / invoicing compliance

- Invoices carry Indian tax fields (tax rate in bps per document, GSTIN on the organisation,
  tax split in JSON exports/PDF totals) but Rebench does **not** claim GST compliance:
  no e-invoicing, no e-way bills, no HSN/SAC master data, no GSTR filing exports.
  Accountants should review output before statutory use.
- Quote/invoice PDFs are functional but plain (no custom letterhead/logo upload yet).

## Inventory

- Barcode "scanning" is a generated visual code + manual entry; there is no camera-based
  scanner (device keyboards/scanners can type into the search field).
- Negative stock is blocked (409) rather than allowed-with-authorisation; shops that physically
  overdraw parts need the adjustment flow or a future override permission.
- No purchase orders / goods-received flow; stock-in is via item creation or manual adjustments
  with a reason (all movements are recorded and auditable).

## Multi-branch

- Branches exist as records (Business plan) and tickets can reference a branch, but inventory,
  staff assignments and reporting are still effectively single-branch (branch-scoped stock
  ledgers and per-branch login scoping are future work).

## Platform / ops

- Photo storage defaults to local disk; use the S3 adapter (`STORAGE_DRIVER=s3`) for multi-instance deployments.
- No built-in error-tracking/metrics; `/api/health` is the only probe.
- Organisation deletion is a **request** flow (owner requests; an operator completes erasure
  out-of-band). There is no self-serve irreversible delete button by design.
- Sessions are database-backed (good for revocation/RBAC changes) — plan DB capacity accordingly.

## Frontend

- shadcn/ui-style components are implemented locally (same API/variants) instead of generating the
  full upstream registry; this keeps the bundle small and avoids vendoring unused components.
- The Kanban supports drag-between-columns via native HTML5 drag-and-drop; on touch devices use the
  status buttons on the ticket detail page.
- Print styles are minimal; use the PDF download for customer documents.

## Testing status

- Backend integration suite (real PostgreSQL): green — see README "Testing".
- Frontend: typechecks and production build pass; the demo workflow (`tests/demo-workflow.mjs`)
  and Playwright smoke (`tests/smoke.spec.ts`) exercise the UI against a live server.
  Full browser E2E coverage is a follow-up, not something to claim today.
