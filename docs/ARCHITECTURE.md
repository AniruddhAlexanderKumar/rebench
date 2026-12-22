# Rebench Architecture

## Overview

Rebench is a multi-tenant SaaS for electronics repair businesses. One organisation = one
repair shop (or small chain). Every tenant-owned row carries `organisation_id` and every
API query is scoped by the organisation in the session — cross-tenant access returns 404.

```
┌──────────────────────────────┐      ┌──────────────────────────────┐
│  apps/web  (Vite + React)    │      │  apps/api  (Express + TS)    │
│  public pages + app shell    │ ───► │  REST API, session cookies   │
│  relative /api calls         │      │  Drizzle ORM                 │
└──────────────────────────────┘      └──────────────┬───────────────┘
                                                     │
                              ┌──────────────────────▼───────────────┐
                              │  PostgreSQL 16 (Drizzle migrations)  │
                              │  transactions for stock & payments   │
                              └──────────────────────────────────────┘
        Razorpay (Subscriptions API + signed webhooks) ◄── server-side only
        SMTP (or dev outbox)  ·  Local disk / S3 storage for ticket photos
```

## Repository layout

```
rebench/
├── apps/
│   ├── web/          React + Vite + TypeScript + Tailwind CSS (frontend)
│   └── api/          Express + TypeScript + Drizzle (backend)
├── packages/
│   └── shared/       Domain constants, status machine, money/tax maths, plan types
├── database/
│   └── migrations/   Drizzle-generated SQL migrations (committed)
├── docs/             Audit, architecture, API, deployment, billing, limitations
├── tests/            Demo workflow script + Playwright smoke spec
├── .github/workflows CI (Postgres service, typecheck, tests, builds)
├── docker-compose.yml  postgres + api + web for local full-stack runs
├── .env.example
└── README.md
```

## Backend design (apps/api)

- **Stack:** Node 20, Express 5, TypeScript (ESM), Drizzle ORM + `pg`, Zod validation,
  `bcryptjs` (cost 12), Helmet, CORS (credentials), express-rate-limit on auth routes.
- **Sessions:** opaque random tokens; only SHA-256 hashes stored in the `sessions` table.
  Cookie is `httpOnly`, `SameSite=Lax`, `Secure` in production. Password reset revokes all sessions.
- **Tokens for email verification / password reset / employee invites:** same pattern
  (random token, hashed at rest, single-use, expiring).
- **Tenancy:** `requireAuth` resolves `{ userId, organisationId, role }` from the session;
  route handlers always filter by `organisationId`. There is no "super-admin" shortcut in the API.
- **RBAC:** permission matrix in `src/middleware/permissions.ts`
  (owner / manager / technician / receptionist). Enforced server-side via `requirePermission`.
  The frontend mirrors it only to hide controls.
- **Plans & feature gates:** `src/billing/plans.ts` is the single source of truth for pricing
  and limits. `effectivePlan(org)` downgrades to Free after a paid period ends. Enforcement
  points: monthly ticket creation, employee invites/acceptance, inventory item cap (Free),
  branch creation (Business), advanced profitability endpoint (Pro+).
- **Money:** integer paise everywhere; tax rates in basis points. Totals are always recomputed
  server-side (`computeTotals` in `@rebench/shared`) — client-sent totals are ignored.
- **Stock integrity:** applying/returning a part runs in a single transaction with
  `SELECT … FOR UPDATE` on the inventory row, checks sufficient stock (never negative),
  writes a `stock_movements` row with the resulting balance, and supports idempotency keys.
  Cancelling a ticket returns all applied parts in the same transaction as the status change.
- **Document numbers:** per-organisation counters (`ticket_seq`, `quote_seq`, `invoice_seq`)
  incremented with `UPDATE … RETURNING` inside the creation transaction → `RB-0001`, `QT-0001`, `INV-0001`.
- **Audit:** `audit_logs` written for security-relevant and financial actions (logins are not
  logged, but registrations, invites, status changes, part movements, payments, refunds,
  approvals, exports, billing events are).
- **Notifications:** a `notifications` row is written for every customer-facing event and email
  delivery is attempted via SMTP (nodemailer). Without SMTP, mail goes to a dev outbox file
  (`OUTBOX_DIR/emails.jsonl`) and the row is marked `skipped` — production must set SMTP.
  SMS/WhatsApp channels exist as typed, disabled modules that record `skipped` rows.
- **Files:** ticket photos via a storage adapter (`src/lib/storage.ts`): local disk by default,
  S3-compatible when `STORAGE_DRIVER=s3`. Uploads are type- and size-checked (JPEG/PNG/WebP, 5 MB).
- **PDFs:** quotations/invoices rendered server-side with PDFKit from database records.
- **Customer tracking:** staff create a random bearer token per ticket; only its hash, expiry
  and revocation state are stored. Public endpoints return a sanitised view (no internal notes,
  no costs, no other customers).

## Frontend design (apps/web)

- React 18 + Vite + React Router + Tailwind CSS v4. UI primitives in `components/ui.tsx`
  follow shadcn/ui conventions (tokens, variants) without pulling in the full component
  registry — see docs/KNOWN_LIMITATIONS.md.
- All screens call the real API (relative `/api` URLs; Vite proxies in dev/preview).
  No mock/fake data is shipped: dashboards, Kanban, tables and reports render only API responses,
  with explicit loading/empty/error states.
- Pricing is fetched from `GET /api/billing/plans` — never hardcoded in components.
- Public customer tracking page (`/track/:token`) needs no account.

## Data model highlights

23 tables: organisations, branches, users, sessions, auth_tokens, customers, devices,
repair_tickets, ticket_status_history, ticket_notes, ticket_photos, ticket_parts,
inventory_items, suppliers, stock_movements, quotations, quotation_lines, invoices,
invoice_lines, payments, notifications, audit_logs, billing_events, subscription_payments.

Key invariants enforced in code + DB constraints:
unique per-org document numbers, unique SKU/barcode per org, unique user email,
unique hash per session/token, non-negative stock via transactional checks,
invoice payments capped at outstanding balance, refunds capped at amount paid.

## Deployment shape

- **Frontend:** static build (`apps/web/dist`) — Vercel-compatible (`vercel.json` SPA rewrites);
  set `VITE_API_URL` to the API origin if not served same-origin.
- **Backend:** long-running Node process (Render / Docker / VM). `docker-compose.yml` runs
  Postgres + API + Web locally. Migrations run at API startup when `RUN_MIGRATIONS=true`.
- **Database:** any PostgreSQL 14+ (Neon/Supabase/RDS/local). Use a pooled connection string
  in serverless-ish environments; the API uses a small `pg` pool per instance.

See docs/DEPLOYMENT.md for step-by-step instructions and docs/BILLING.md for Razorpay setup.
