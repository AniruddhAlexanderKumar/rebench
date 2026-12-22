# Rebench Deployment

## Option A — Docker Compose (local or single-server)

```bash
cp .env.example .env        # fill in DATABASE_URL etc. (compose defaults also work for a quick spin-up)
docker compose up --build
```

- Web: http://localhost:5173 (Vite preview on 4173 internally, proxied by Compose to 5173)
- API: http://localhost:4000 (`GET /api/health`)
- Postgres: `postgres:16-alpine` on 5432, data in the `rebench_pgdata` volume.

Compose sets `RUN_MIGRATIONS=true` for the API so the schema is created automatically on first boot.
For production hosts, prefer a managed database (below) and set `DATABASE_URL` accordingly.

## Option B — Split deploy (recommended for production)

### Frontend (Vercel or any static host)
- Build: `npm install && npm run build` from `apps/web` (workspace root also works: `npm run build -w @rebench/web`).
- Output: `apps/web/dist`. The repo-root `vercel.json` handles SPA routing for Vercel (the Vercel
  project `rebench-ak` is configured with root directory = repo root, install `npm install`,
  build `npm run build:shared && npm run build -w @rebench/web`, output `apps/web/dist`).
- Production wiring: the **first** Vercel rewrite proxies `/api/:path*` to the Render backend
  (`https://rebench-api.onrender.com/api/:path*`); the SPA fallback rewrite comes after it.
  Leave `VITE_API_URL` **unset** on Vercel so the frontend uses relative same-origin `/api` calls —
  session cookies then flow through the proxy as first-party cookies (required for the
  `SameSite=Lax` session auth to work). Do not point `VITE_API_URL` at the Render origin directly.
- Note: `VITE_*` values are baked in at build time.

### Backend (Render / Fly / VM / Docker)
- Build the API image: `docker build -f apps/api/Dockerfile .` (multi-stage, runs migrations on boot
  when `RUN_MIGRATIONS=true`, listens on `$PORT`).
- Required env (see `.env.example`): `DATABASE_URL`, `SESSION_SECRET`, `WEB_ORIGIN`
  (comma-separated allowed origins), `APP_URL` (public web origin used in email links),
  `COOKIE_SECURE=true` behind HTTPS. Optional: SMTP, S3, Razorpay.
- Health check: `GET /api/health`.

### Database
- Any PostgreSQL 14+. Create the database, then either let the API migrate on boot
  (`RUN_MIGRATIONS=true`) or run `npm run db:migrate -w @rebench/api` with `DATABASE_URL` set.
- Use `sslmode=require` in the connection string for managed providers that need it.

## Configuration reference

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `PORT` | no (4000) | API port |
| `NODE_ENV` | production on deploy | Secure cookies etc. |
| `WEB_ORIGIN` | recommended | Comma-separated browser origins allowed by CORS |
| `APP_URL` | recommended | Public base URL used in email links |
| `SESSION_SECRET` | yes | Signs/derives session cookie material — use a long random value |
| `COOKIE_SECURE` | recommended | `true` behind HTTPS |
| `RUN_MIGRATIONS` | no | `true` to migrate at startup |
| `ALLOW_DEV_PLAN_ACTIVATION` | no | **Dev/demo only** — enables free plan activation; keep `false` in production |
| `INTELLIGENCE_ADMIN_EMAIL` | no | Intelligence admin email (default `kaniruddh14962@gmail.com`) |
| `INTELLIGENCE_INITIAL_PASSWORD` | first setup only | Provisions the Intelligence admin on first login (forced change + TOTP enrolment). Set in hosting secrets, never in git; remove after provisioning. See docs/INTELLIGENCE.md |
| `SMTP_HOST/PORT/USER/PASS/FROM` | no | Real email delivery; without it, mail goes to the dev outbox (`OUTBOX_DIR`) |
| `OUTBOX_DIR` | no | Where the dev mail outbox writes `emails.jsonl` |
| `STORAGE_DRIVER` | no | `local` (default) or `s3` |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | when s3 | S3-compatible storage for ticket photos |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_ID_PRO`, `RAZORPAY_PLAN_ID_BUSINESS` | for billing | See docs/BILLING.md |

## Reverse-proxy / same-origin note

The web app calls relative `/api` URLs by default. In Docker/Compose and in the `apps/web/Dockerfile`,
Vite preview proxies `/api` to `API_PROXY_URL` (default `http://localhost:4000`). On Vercel, either set
`VITE_API_URL` to the API origin or add a rewrite from `/api/*` to the API. Session cookies are
`SameSite=Lax`; cross-origin deployments must use HTTPS and explicit `WEB_ORIGIN` allowlists
(do not use `WEB_ORIGIN=*` with credentialed requests in production).

## Production checklist

- [ ] Backups for Postgres; test a restore.
- [ ] TLS termination (platform-provided) + `COOKIE_SECURE=true`, `NODE_ENV=production`.
- [ ] Strong `SESSION_SECRET`; rotate if leaked.
- [ ] SMTP configured (email verification, resets, invitations, customer notifications) — verify deliverability (SPF/DKIM on your domain).
- [ ] Razorpay live-mode checklist in docs/BILLING.md when ready to charge.
- [ ] `ALLOW_DEV_PLAN_ACTIVATION=false`.
- [ ] Monitoring: `/api/health`, log aggregation, error tracking (e.g. Sentry) — not bundled.
- [ ] Review docs/KNOWN_LIMITATIONS.md before calling this production-complete.
