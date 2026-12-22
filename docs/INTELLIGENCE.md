# Rebench Intelligence — Private Platform Analytics

Rebench Intelligence is a **separate, restricted administrator area** (`/intelligence/login`,
`/intelligence/dashboard`, API under `/api/intelligence/*`) for platform-level, privacy-preserving
analytics. It is not part of the tenant product: normal Rebench users cannot access it, tenant
sessions are never accepted there, and Intelligence sessions carry no tenant role.

## Administrator provisioning & authentication

- Exactly one authorised administrator exists. The email defaults to
  `kaniruddh14962@gmail.com` (override with `INTELLIGENCE_ADMIN_EMAIL`).
- The initial password is provisioned **only** from the deployment secret
  `INTELLIGENCE_INITIAL_PASSWORD`. It is hashed (bcrypt, cost 12) at provisioning and never
  stored or shipped anywhere else. If the variable is unset and no admin exists, login returns
  `503 intelligence_not_configured`.
- **Forced first-login flow:** change the initial password (12+ chars) → only then is
  dashboard data accessible. The API enforces this server-side
  (`403 intelligence_password_change_required`), not just in the UI.
- Subsequent logins: password → full session (8 h, httpOnly cookie scoped to
  `/api/intelligence`, `Secure` in production). **Password-only authentication** — there is
  no 2FA/TOTP step.
- **Password recovery:** `POST /api/intelligence/forgot-password` sends a single-use,
  1-hour reset link to the admin email (generic response either way, so the endpoint does
  not reveal whether an account exists); `POST /api/intelligence/reset-password` sets the
  new password and revokes all existing Intelligence sessions.
- Brute-force defences: IP rate limiting on login/recovery endpoints, account lockout for
  15 minutes after 5 failed passwords, and a dedicated audit log
  (`intelligence_audit_logs`: logins, failures, lockouts, password changes and resets,
  dashboard views, exports). Audit records are retained for **one year**
  (`purgeExpiredIntelligenceAudit` runs at boot).
- Production setup: set a strong unique `INTELLIGENCE_INITIAL_PASSWORD` in your hosting
  secret manager, start the API once, complete the forced password change, then
  **remove the variable** from the environment.

## What the dashboard measures (genuine data only)

All figures are computed live from PostgreSQL; nothing is fabricated or sampled. With little
data, sections show honest empty states.

- **Platform growth:** total users/organisations, organisations active in range, DAU/WAU/MAU
  (distinct signed-in users per 1/7/30 days), new registrations (with per-day series),
  30-day cohort retention, all vs. the previous equal-length period.
- **Commercial:** paying organisations (effective plan), MRR/ARR from server-side plan prices,
  subscription distribution, paid conversion rate, churn in range, Razorpay failure events,
  collected subscription revenue (per-day series).
- **Repair industry (opt-in only):** device categories, fault categories (keyword-classified
  from reported problems), average turnaround, average/total billed, commonly replaced
  component categories, completion rate, warranty-claim trend (repeat repairs on devices still
  under warranty).
- **Product:** feature usage/adoption derived from audit-log actions, processing errors
  (failed notifications + payment failures), in-process HTTP performance since boot
  (requests, 5xx, average latency, uptime), and customer feedback — currently **not collected**,
  so the dashboard shows an explicit empty state rather than inventing sentiment.
- **Research & exports:** date-range filters (presets or custom, max 366 days), CSV/XLSX exports
  of the full report or individual sections, every export audit-logged.

## Privacy architecture

- **Consent first:** industry benchmarking includes only organisations whose owner opted in
  (`organisations.analyticsOptIn`, set at registration or in Settings → Analytics preferences).
  Platform/commercial sections contain platform-level totals only — never per-organisation rows.
- **Small-group suppression:** any industry category contributed by fewer than **5 organisations**
  is suppressed (counts hidden) in both dashboard and exports. Industry sections remain empty
  until at least 5 organisations have opted in.
- **No identifiers in analytics:** queries never select customer names/contacts, device serials,
  invoice/quote numbers, emails, or free-text beyond fault categorisation. Exports contain
  aggregates only and are covered by tests asserting identifier absence.
- **Withdrawal/deletion:** owners can withdraw consent in Settings (or
  `POST /api/organisation/analytics/withdraw`). Aggregates are recomputed live, so withdrawal
  removes the organisation from all future reports immediately. Operational records follow the
  normal workspace retention/deletion-request process.
- **Isolation:** tenant tables and Intelligence tables are separate; nothing is combined across
  products. The reusable pattern (`computeIntelligenceStats` + suppression + export builders in
  `apps/api/src/intelligence/` and `apps/api/src/routes/intelligence.ts`) is deliberately
  product-agnostic so future Aᴷ products can adopt the same permission-based, aggregated
  reporting model without sharing identifiable records.
