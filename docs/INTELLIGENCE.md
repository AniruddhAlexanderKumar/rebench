# Rebench Intelligence

Rebench Intelligence is a private platform-admin area with a dedicated admin table, session cookie, and audit log. Tenant users and sessions are never accepted in this area.

## Authentication and recovery

- The initial admin password is provisioned from `INTELLIGENCE_INITIAL_PASSWORD` and must be changed at first login.
- Subsequent login uses the admin password and an eight-hour httpOnly session scoped to `/api/intelligence`.
- There is no 2FA/TOTP and no email-link or unauthenticated password-reset endpoint.
- Recovery is deliberately restricted to an already authenticated Intelligence administrator and requires confirmation of the current admin password. `POST /api/intelligence/recovery-codes/regenerate` replaces and returns ten one-time codes; only hashes are stored. `POST /api/intelligence/recover-password` changes the password after current-password confirmation, audits the action, clears lockout state, revokes all Intelligence sessions, and requires a fresh login. The codes are an offline backup record; administrator password recovery remains gated by the privileged authenticated procedure.
- Login is IP-rate-limited and the account is locked for 15 minutes after five failed passwords.
- Recovery, login failures, lockouts, password changes, dashboard views, and exports are audit-logged. Audit records are retained for one year.

## Analytics and exports

Intelligence reports aggregate platform usage, growth, retention, MRR/ARR, churn, opt-in industry benchmarking, and product usage. Industry reporting is opt-in only, suppresses small cohorts, and excludes direct customer/business identifiers. CSV/XLSX exports are audited.
