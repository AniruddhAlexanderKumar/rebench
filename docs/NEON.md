# Neon PostgreSQL for Rebench

Rebench keeps its existing architecture on Neon: **Drizzle ORM + `pg` (node-postgres)**
against the same PostgreSQL schema and migrations in `database/migrations/`. No driver
swap — the long-running Express API on Render is a stateful Node server, for which a
`pg` Pool against Neon's pooled endpoint is the right fit (the Neon serverless driver
is aimed at edge/serverless runtimes, which this backend is not).

## Connection model

| Variable | Endpoint | Used for |
|---|---|---|
| `DATABASE_URL` | Neon **pooled** (`…-pooler.…`, `sslmode=require`) | API runtime queries (Drizzle/`pg` Pool) |
| `DATABASE_URL_UNPOOLED` | Neon **direct** (no `-pooler`) | Migrations only (`runMigrations` prefers it, dedicated 1-connection pool) |

SSL is enforced by the connection strings (`sslmode=require`); `normalizeConnectionString`
in `apps/api/src/db/client.ts` also adds it defensively for `*.neon.tech` hosts when missing.

## CLI setup (already initialised in this repo)

Project `rapid-butterfly-38163586`, org `org-lively-king-08960574`, branch `production`,
service `postgres` — linked via `neon init` (`.neon` context + `neon.ts` policy;
`@neon/config`/`@neon/env` are root dev-tier dependencies for the CLI/policy only).

Commands:

```bash
npm i -g neon@latest        # or use npx neon@latest throughout
neon init -y --org-id org-lively-king-08960574 --project-id rapid-butterfly-38163586 --branch production --services postgres
neon deploy                 # applies neon.ts + pulls env vars into .env.local (git-ignored)
```

> Note: in headless/cloud sandboxes `neon login` needs a browser callback on that machine
> (or a forwarded port). The portable path there is an API key from
> https://console.neon.tech/app/settings/api-keys provided as the `NEON_API_KEY`
> environment secret to the sandbox/host — never paste it into chat or commit it.

## Render production configuration (manual env entry)

In the Render web service for `apps/api`, enter:

| Render env var | Value |
|---|---|
| `DATABASE_URL` | Neon **pooled** URL (from `.env.local` after `neon deploy`/`neon env pull`, key `DATABASE_URL`) |
| `DATABASE_URL_UNPOOLED` | Neon **direct** URL (key `DATABASE_URL_UNPOOLED`) |
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` |
| `WEB_ORIGIN` | `https://rebench-ak.vercel.app` |
| `APP_URL` | `https://rebench-ak.vercel.app` |
| `RUN_MIGRATIONS` | `true` (applies pending migrations on boot over the direct connection) |
| `SESSION_SECRET` | long random secret |
| `INTELLIGENCE_INITIAL_PASSWORD` | strong one-time secret to provision the Intelligence admin (then remove after first login + 2FA enrolment) |
| `ALLOW_DEV_PLAN_ACTIVATION` | `false` |
| `PORT` | provided by Render (do not hardcode) |

Optional when available: `SMTP_*` for real email, `RAZORPAY_*` (Test Mode) for billing,
`S3_*` + `STORAGE_DRIVER=s3` for photo storage.

After deploy, verify:

```bash
curl https://<your-render-service>.onrender.com/api/health
# → {"ok":true,"service":"rebench-api","database":"up"}
```

Then set `VITE_API_URL=https://<your-render-service>.onrender.com` on the Vercel
`rebench-ak` project and redeploy the frontend.

## Local verification against Neon

```bash
neon deploy                      # writes .env.local with DATABASE_URL + DATABASE_URL_UNPOOLED
npm run build                    # shared + api + web must pass
npx neon-env run -- npm run db:migrate -w @rebench/api   # migrations over direct URL
npx neon-env run -- npm run dev -w @rebench/api          # API against pooled URL
curl http://localhost:4000/api/health
```

`.env.local` (and `.env`) are git-ignored — never commit Neon credentials.
