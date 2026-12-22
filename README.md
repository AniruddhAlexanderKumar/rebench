# Rebench — Repair. Track. Grow.

*A product by Aᴷ*

Rebench is an open-source SaaS for electronics repair businesses (phones, laptops, and general
electronics), built for the Indian market. It runs the complete workshop workflow:

**Customer arrives → device registered → repair ticket → diagnosis → quotation → repair →
inventory updated → invoice → payment → device returned** — with a secure tracking link the
customer can use to follow their repair and approve quotes.

Authentication, multi-tenant organisations with RBAC, quotations, invoicing, transactional
inventory, real dashboards, and Razorpay test-mode subscriptions are implemented and tested
against a real PostgreSQL database. **No fake/demo data is rendered by the app** — every number
comes from your database.

## Quick start (local)

Prerequisites: Node 20+, npm 10+, PostgreSQL 14+ (or Docker).

```bash
git clone https://github.com/AniruddhAlexanderKumar/rebench.git
cd rebench
npm install

# 1) Database
cp .env.example .env
#    edit DATABASE_URL (local example below) — then create the DB and migrate:
#    createdb rebench   (if not using Docker)
DATABASE_URL=postgresql://user:pass@localhost:5432/rebench npm run db:migrate -w @rebench/api

# 2) Run the API  (terminal 1)
DATABASE_URL=postgresql://user:pass@localhost:5432/rebench \
ALLOW_DEV_PLAN_ACTIVATION=true \
npm run dev -w @rebench/api
# → http://localhost:4000/api/health

# 3) Run the web app (terminal 2)
npm run dev -w @rebench/web
# → http://localhost:5173
```

Then register your shop (the "Create your shop — free" button). In local dev, emails
(verification, invites, customer notifications) are written to the dev outbox
(`apps/api/outbox/emails.jsonl`) — open that file to click through email links.

### Docker Compose

```bash
cp .env.example .env
docker compose up --build
# web → http://localhost:5173   api → http://localhost:4000/api/health
```

### 30-second API demo (no browser needed)

With the API running:

```bash
node tests/demo-workflow.mjs
# exercises: register → customer → laptop → ticket RB-0001 → stock → quote QT-0001
# → approval → part deduction (stock 4→3) → invoice INV-0001 → payment → completion
```

## What's implemented

**Accounts & organisations** — registration with business onboarding, email verification,
password reset, secure session cookies (httpOnly, hashed tokens), employee invites,
role-based access (Owner / Manager / Technician / Receptionist), strict per-organisation
data isolation, audit logging, JSON data export and a deletion-request flow.

**Repair tickets** — unique per-shop numbers (`RB-0001`…), customer + device capture
(reported problem, condition notes, photos, priority, warranty months, technician assignment,
estimates), the full status lifecycle (Received → … → Completed/Cancelled) with timestamped
history, Kanban board + searchable table, and a "repeat repair under warranty" flag.

**Customers & devices** — profiles with devices, tickets, quotes, invoices, outstanding
balances and live warranty status; device history across visits.

**Inventory** — items with SKU/barcode/category/cost/selling price/stock/min-level/location,
suppliers, and recorded movements. Applying a part to a repair deducts stock **transactionally**
(row-locked, idempotent, never negative); cancelling a repair returns parts automatically.
Low-stock alerts with suggested reorder quantities.

**Quotations & invoices** — line items (labour/parts/fees), discounts, tax (bps), server-side
totals, validity, explicit recorded approvals, revisions, convert quote→invoice, partial
payments, refunds, overdue handling, and server-rendered PDFs. Numbers are INR paise integers
end-to-end (no float money). *Rebench does not claim GST filing compliance — see docs/KNOWN_LIMITATIONS.md.*

**Customer tracking** — staff generate an expiring, revocable tracking link per repair; customers
see only their own repair, can approve/reject quotes, and download their invoice PDF.
Internal notes and costs are never exposed.

**Dashboard & reports** — real aggregates only: active/completed tickets, quotes awaiting
approval, outstanding payments, revenue (with per-day chart), average turnaround, low stock,
technician workload, and per-job gross profitability on Pro/Business.

**Plans & Billing (Razorpay test mode)** — server-configured plans enforced server-side,
never hardcoded in the frontend:

| | Free ₹0 | Pro ₹399/mo | Business ₹999/mo |
|---|---|---|---|
| Tickets / month | 20 | Unlimited | Unlimited |
| Employees | 1 | 3 | 10 |
| Inventory | Basic (100 items) | Full | Full |
| Analytics | Basic | Advanced | Advanced |
| Branches | 1 | 1 | Multiple |

Payments run through Razorpay's Subscriptions API with **server-side verification and signed,
idempotent webhooks** — a frontend callback alone never activates a paid plan.
See [docs/BILLING.md](docs/BILLING.md) for the test-mode runbook and live go-live checklist.

**Differentiators built in** — warranty tracking with repeat-repair flags, per-job gross
profitability, smart low-stock alerts. No AI features (nothing here needs them).

**Rebench Intelligence (private admin area)** — a separate, restricted dashboard at
`/intelligence/login` + `/intelligence/dashboard` for platform analytics: growth, active users,
retention, MRR/ARR, churn, industry benchmarking (opted-in organisations only, small groups
suppressed), product-usage and performance signals, CSV/XLSX exports and a full admin audit log.
It has its own administrator account (provisioned from the `INTELLIGENCE_INITIAL_PASSWORD`
deployment secret, forced password change on first login, and privileged authenticated recovery) and is never accessible to
tenant users. See [docs/INTELLIGENCE.md](docs/INTELLIGENCE.md).

## Tech stack

- **Web:** React 18 + TypeScript + Vite + Tailwind CSS v4 (shadcn/ui-style components)
- **API:** Node 20 + Express 5 + TypeScript (ESM), Zod validation, bcryptjs, Helmet, rate limiting
- **Data:** PostgreSQL 16 via Drizzle ORM; SQL migrations in `database/migrations/`
- **Shared:** `@rebench/shared` — status machine, RBAC/plan types, integer-paise money maths
- **Billing:** Razorpay Subscriptions API + webhooks (test mode until you add live keys)
- **Files:** local disk by default, S3-compatible adapter included
- **Tests:** Vitest (unit + real-Postgres integration), Playwright smoke spec, demo workflow script

## Repository layout

```
apps/web/            React frontend (public site + staff app + customer tracking)
apps/api/            Express API (auth, tickets, inventory, quotes, invoices, billing…)
packages/shared/     Domain constants and money maths shared by web + api
database/migrations/ Drizzle SQL migrations (23 tables)
docs/                ARCHITECTURE · API · BILLING · DEPLOYMENT · KNOWN_LIMITATIONS · OPEN_SOURCE_AUDIT
tests/               demo-workflow.mjs (API golden path) · smoke.spec.ts (Playwright)
docker-compose.yml   postgres + api + web
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md) · [API reference](docs/API.md) · [Intelligence](docs/INTELLIGENCE.md)
- [Deployment](docs/DEPLOYMENT.md) · [Billing / Razorpay](docs/BILLING.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md) · [Open-source audit](docs/OPEN_SOURCE_AUDIT.md)

## Testing

```bash
# shared money/status unit tests
npm run test -w @rebench/shared -- --run

# API smoke + integration against real PostgreSQL (needs DATABASE_URL, see apps/api vitest setup)
npm run test -w @rebench/api -- --run

# typecheck everything + production build
npm run build:shared
npm run typecheck -w @rebench/api && npm run typecheck -w @rebench/web
npm run build -w @rebench/web

# golden-path demo against a running API
node tests/demo-workflow.mjs

# browser smoke (API + web running)
BASE_URL=http://localhost:5173 npx playwright test tests/smoke.spec.ts
```

Latest results at time of writing: shared unit tests pass; API smoke 4/4 and integration 24/24
pass against PostgreSQL; web typecheck + production build clean. CI (`.github/workflows/ci.yml`)
runs the same gates with a Postgres service container.

## Environment variables

Copy `.env.example` and fill in values. Never commit real secrets.

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | ✅ | Postgres connection string |
| `SESSION_SECRET` | ✅ | Long random value for session security |
| `WEB_ORIGIN` | recommended | Browser origins allowed (comma-separated) |
| `APP_URL` | recommended | Public URL used in email links |
| `PORT` / `NODE_ENV` | no | Defaults 4000 / development |
| `SMTP_HOST/PORT/USER/PASS/FROM` | no* | *Required in production for real email; otherwise dev outbox |
| `STORAGE_DRIVER=s3` + `S3_*` | no | S3-compatible photo storage |
| `RAZORPAY_KEY_ID/SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_ID_PRO/BUSINESS` | for billing | Test-mode keys until live activation |
| `ALLOW_DEV_PLAN_ACTIVATION` | no | Dev/demo only — keep `false` in production |
| `INTELLIGENCE_ADMIN_EMAIL` | no | Intelligence admin email (defaults to the authorised admin) |
| `INTELLIGENCE_INITIAL_PASSWORD` | first setup | Secret used once to provision the Intelligence admin, who must change it at first login. Never commit a real value |

## License

MIT — see [LICENSE](LICENSE). Rebench is an independent implementation; it reuses no code from
GPL-3.0 or Elastic-License projects. The full provenance audit is in
[docs/OPEN_SOURCE_AUDIT.md](docs/OPEN_SOURCE_AUDIT.md).

## Status & honest gaps

Rebench's core (auth, tickets, inventory, quotes, invoices, tracking, dashboards, plans,
Razorpay test mode) is implemented and tested. Deliberately **not** production-complete yet:
SMTP must be configured for real email, SMS/WhatsApp are disabled modules, GST filing/e-invoicing
is out of scope, multi-branch is basic, and live Razorpay charging needs your merchant account.
Details and production blockers: [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).


### Email-optional authentication

SMTP is optional. Employee invitations return a copyable, single-use link that expires after 24 hours; email delivery, when configured, is only an additional notification. Account setup and authenticated code regeneration show ten offline recovery codes once. Store them securely; each code can reset a tenant password once and recovery revokes all tenant sessions. Intelligence administrator recovery is separate and requires an authenticated privileged procedure with the current password.
