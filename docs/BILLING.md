# Rebench Billing — Razorpay (Test Mode) Runbook

Rebench sells three plans (server-configured in `apps/api/src/billing/plans.ts`, served at
`GET /api/billing/plans`): Free ₹0 (20 tickets/mo, 1 employee, 100 inventory items),
Pro ₹399/mo (unlimited tickets, 3 employees, advanced analytics),
Business ₹999/mo (10 employees, multiple branches, advanced analytics).

## How it works

1. **Frontend never hardcodes privileges.** It fetches plans from the API and renders what the server says.
2. **Subscription creation is server-side.** `POST /api/billing/subscriptions` (owner only) calls
   Razorpay's Subscriptions API with `RAZORPAY_KEY_ID/SECRET` and the configured Plan ID, stores the
   subscription ID on the organisation, and returns Razorpay's `short_url` for checkout redirect.
3. **Activation requires server-side proof — two independent paths:**
   - `POST /api/billing/verify` fetches the subscription directly from Razorpay and activates only if
     Razorpay reports it `active`/`authenticated`.
   - Webhooks (below) activate/extend plans on `subscription.activated` / `subscription.charged`.
   A browser "payment success" callback alone never activates anything.
4. **Webhooks:** `POST /api/billing/webhook` is mounted **before** JSON parsing and verifies
   `x-razorpay-signature` = HMAC-SHA256(raw body, `RAZORPAY_WEBHOOK_SECRET`) with a constant-time
   comparison. Events are idempotent: the `x-razorpay-event-id` header (fallback: hash of payload)
   is stored in `billing_events` with a unique constraint; duplicates return `{duplicate: true}`.
   Handled events: `subscription.activated`, `subscription.charged` (records a `subscription_payments`
   ledger row, deduplicated by Razorpay payment ID), `subscription.cancelled` (cancel-at-period-end),
   `subscription.completed` (downgrade to Free), `subscription.halted` / `payment.failed` (past_due),
   `subscription.pending` / `resumed`.
5. **Effective plan:** `effectivePlan(org)` in `plans.ts` is the only enforcement source. A paid plan
   whose `currentPeriodEnd` has passed (including cancelled subscriptions) evaluates to Free.
   Enforcement points: ticket creation (monthly count), employee invites/acceptance (active + pending
   seats), inventory creation (Free cap), branch creation (Business only), profitability report (Pro+).

## Test-mode setup (no live money)

1. Create a Razorpay account and enable **Test Mode**.
2. In the Razorpay Dashboard (Test Mode) → Subscriptions → Plans, create two plans:
   Pro ₹399/month and Business ₹999/month. Copy their Plan IDs (`plan_…`).
3. Keys: Dashboard → Settings → API Keys (Test Mode) → Key ID / Key Secret.
4. Webhook: Dashboard → Settings → Webhooks → add your API's public URL
   `https://<your-api>/api/billing/webhook` with a generated secret and the subscription/payment events.
   For localhost testing use a tunnel (e.g. ngrok) pointing at your API port.
5. Set on the API server:

   ```
   RAZORPAY_KEY_ID=rzp_test_…
   RAZORPAY_KEY_SECRET=…
   RAZORPAY_WEBHOOK_SECRET=…
   RAZORPAY_PLAN_ID_PRO=plan_…
   RAZORPAY_PLAN_ID_BUSINESS=plan_…
   ```

6. As a business owner in Rebench: Billing → choose Pro → "Subscribe via Razorpay" → pay with a
   Razorpay test card/UPI → you are redirected back → the app calls `/verify` and the webhook also
   fires; the plan flips to Pro and usage limits update immediately. Subscription charges appear in
   Billing history. Test cards/UPI IDs are documented by Razorpay (test mode never charges real money).

If Razorpay keys are absent the API returns `503 billing_not_configured` on subscription creation —
it never silently "activates" a paid plan.

## Dev/demo activation (not for production)

For local demos without a Razorpay account, set `ALLOW_DEV_PLAN_ACTIVATION=true` on the API.
Then an owner can use Billing → "Activate … (dev)" (`POST /api/billing/dev-activate`), which sets the
plan for 30 days with no payment. The endpoint refuses to run in production posture: it is disabled
when the flag is off, and disabled whenever Razorpay keys are configured. **Never set this flag on a
public deployment.**

## Going live checklist

- [ ] Complete Razorpay live merchant verification (business/KYC) — owned by the business, not by Rebench code.
- [ ] Create live-mode Plans (₹399 / ₹999) and copy their Plan IDs.
- [ ] Switch to live Key ID/Secret; set a fresh webhook secret and register the live webhook URL.
- [ ] Set `ALLOW_DEV_PLAN_ACTIVATION=false`, `NODE_ENV=production`, `COOKIE_SECURE=true`.
- [ ] Test the full flow in live mode with a small real transaction and refund/cancel path.
- [ ] Reconcile `subscription_payments` against Razorpay dashboard payouts during the first cycle.

## Automated coverage

`apps/api/src/tests/api.integration.test.ts` covers: webhook signature rejection, valid
`subscription.activated` processing, duplicate-event idempotency, plan-limit enforcement
(tickets + employees), and gated profitability after upgrade.
