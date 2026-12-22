import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, CreditCard, Sparkles } from "lucide-react";
import type { PlanId, PlanInfo } from "@rebench/shared";
import { apiGet, apiPost } from "../../lib/api";
import { fmtDate, formatINR } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Badge, Button, Card, ErrorBanner, PageHeader, Spinner, Td, Th } from "../../components/ui";

interface SubscriptionResponse {
  plan: PlanInfo;
  subscription: {
    planId: PlanId; effectivePlanId: PlanId; status: string;
    razorpaySubscriptionId?: string | null;
    currentPeriodStart?: string | null; currentPeriodEnd?: string | null;
    cancelAtPeriodEnd: boolean;
  };
  usage: { employees: number; ticketsThisMonth: number };
  razorpayConfigured: boolean;
  devActivationAllowed: boolean;
}

interface BillingHistory {
  subscriptionPayments: Array<{ id: string; plan: string; amountCents: number; currency: string; status: string; paidAt?: string | null; razorpayPaymentId?: string | null }>;
  billingEvents: Array<{ id: string; eventType: string; status: string; createdAt: string }>;
}

function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const pct = limit === null ? 0 : Math.min(100, Math.round((used / Math.max(1, limit)) * 100));
  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-slate-600">{label}</span>
        <span className="font-semibold text-slate-800">{used} / {limit === null ? "∞" : limit}</span>
      </div>
      <div className="mt-1.5 h-2 rounded-full bg-stone-200">
        <div className={`h-2 rounded-full ${pct >= 90 ? "bg-red-500" : pct >= 70 ? "bg-amber-500" : "bg-brand-600"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function BillingPage() {
  const { refresh, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [sub, setSub] = useState<SubscriptionResponse | null>(null);
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [history, setHistory] = useState<BillingHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, p, h] = await Promise.all([
        apiGet<SubscriptionResponse>("/api/billing/subscription"),
        apiGet<{ plans: PlanInfo[] }>("/api/billing/plans"),
        apiGet<BillingHistory>("/api/billing/history").catch(() => null),
      ]);
      setSub(s);
      setPlans(p.plans);
      setHistory(h);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load billing information.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Returning from Razorpay checkout: verify server-side (never trust the callback alone).
  useEffect(() => {
    const subscriptionId = params.get("subscriptionId") ?? params.get("razorpay_subscription_id");
    if (!subscriptionId) return;
    apiPost<{ plan: string; status: string }>("/api/billing/verify", { subscriptionId })
      .then(async (r) => {
        setNotice(`Subscription check complete — status "${r.status}", current plan: ${r.plan}.`);
        await refresh();
        await load();
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Subscription verification failed."))
      .finally(() => {
        params.delete("subscriptionId");
        params.delete("razorpay_subscription_id");
        setParams(params, { replace: true });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const subscribe = async (plan: "pro" | "business") => {
    setBusyPlan(plan); setError(null); setNotice(null);
    try {
      const res = await apiPost<{ subscriptionId: string; shortUrl?: string | null }>("/api/billing/subscriptions", { plan });
      if (res.shortUrl) {
        window.location.href = res.shortUrl;
        return;
      }
      setNotice("Subscription created. Complete checkout from the link Razorpay emailed you, then return here.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start subscription.");
    } finally {
      setBusyPlan(null);
    }
  };

  const devActivate = async (plan: PlanId) => {
    setBusyPlan(plan); setError(null);
    try {
      await apiPost("/api/billing/dev-activate", { plan });
      setNotice(plan === "free" ? "Reverted to the Free plan (dev mode)." : `Activated the ${plan} plan in dev/demo mode (no payment taken).`);
      await refresh();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Dev activation failed.");
    } finally {
      setBusyPlan(null);
    }
  };

  const cancel = async () => {
    if (!window.confirm("Cancel your paid plan? Access continues until the end of the current period.")) return;
    setBusyPlan("cancel"); setError(null);
    try {
      await apiPost("/api/billing/cancel", {});
      setNotice("Cancellation scheduled — your plan stays active until the period end shown above.");
      await refresh();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel.");
    } finally {
      setBusyPlan(null);
    }
  };

  if (!can("org:billing")) {
    return (
      <div>
        <PageHeader title="Billing" subtitle="Subscription & plans" />
        <Card className="p-6 text-sm text-slate-600">Only the business owner can manage billing. Ask your owner to upgrade or change the plan.</Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Billing" subtitle="Plan, usage and payment history for your business." />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {notice && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> {notice}
        </div>
      )}

      {loading ? <Spinner label="Loading billing…" /> : sub && (
        <>
          <div className="grid gap-5 lg:grid-cols-3">
            <Card className="p-5 lg:col-span-1">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 font-semibold text-slate-900"><CreditCard className="h-5 w-5 text-brand-700" aria-hidden /> Current plan</h2>
                <Badge className="bg-brand-50 text-brand-800">{sub.plan.name}</Badge>
              </div>
              <p className="mt-3 text-3xl font-bold text-slate-900">
                {sub.plan.monthlyPriceCents === 0 ? "₹0" : formatINR(sub.plan.monthlyPriceCents)}
                <span className="text-sm font-medium text-slate-500"> / month</span>
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Status: {sub.subscription.status}
                {sub.subscription.currentPeriodEnd ? ` · renews/ends ${fmtDate(sub.subscription.currentPeriodEnd)}` : ""}
                {sub.subscription.cancelAtPeriodEnd ? " · cancelling at period end" : ""}
              </p>
              <div className="mt-4 space-y-3">
                <UsageMeter label="Repair tickets this month" used={sub.usage.ticketsThisMonth} limit={sub.plan.ticketsPerMonth} />
                <UsageMeter label="Employees" used={sub.usage.employees} limit={sub.plan.maxEmployees} />
              </div>
              {sub.plan.id !== "free" && (
                <Button variant="danger" className="mt-5" loading={busyPlan === "cancel"} onClick={() => void cancel()}>Cancel plan</Button>
              )}
              {!sub.razorpayConfigured && !sub.devActivationAllowed && (
                <p className="mt-4 rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  Razorpay billing is not configured on the server yet (Test Mode keys pending). Paid checkout becomes available once the platform owner adds them — see docs/BILLING.md.
                </p>
              )}
              {sub.devActivationAllowed && (
                <p className="mt-4 flex items-start gap-1.5 rounded-xl bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  Dev/demo mode: Razorpay keys are not configured on this server, so plan changes below activate instantly without payment. Never enable this in production.
                </p>
              )}
            </Card>

            <div className="grid gap-4 sm:grid-cols-3 lg:col-span-2">
              {plans.map((p) => {
                const isCurrent = sub.plan.id === p.id;
                return (
                  <Card key={p.id} className={`flex flex-col p-5 ${isCurrent ? "border-2 border-brand-600" : ""}`}>
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-slate-900">{p.name}</p>
                      {isCurrent && <Badge className="bg-brand-700 text-white">Current</Badge>}
                    </div>
                    <p className="mt-2 text-2xl font-bold text-slate-900">
                      {p.monthlyPriceCents === 0 ? "₹0" : formatINR(p.monthlyPriceCents)}
                      <span className="text-sm font-medium text-slate-500"> /mo</span>
                    </p>
                    <ul className="mt-3 flex-1 space-y-1.5 text-sm text-slate-600">
                      {p.features.map((f) => (
                        <li key={f} className="flex gap-1.5"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />{f}</li>
                      ))}
                    </ul>
                    {!isCurrent && (
                      p.id === "free" ? (
                        sub.devActivationAllowed ? (
                          <Button variant="outline" className="mt-4 w-full" loading={busyPlan === p.id} onClick={() => void devActivate("free")}>Switch to Free (dev)</Button>
                        ) : null
                      ) : sub.devActivationAllowed ? (
                        <Button className="mt-4 w-full" loading={busyPlan === p.id} onClick={() => void devActivate(p.id)}>Activate {p.name} (dev)</Button>
                      ) : sub.razorpayConfigured ? (
                        <Button className="mt-4 w-full" loading={busyPlan === p.id} onClick={() => void subscribe(p.id as "pro" | "business")}>Subscribe via Razorpay</Button>
                      ) : (
                        <Button variant="outline" className="mt-4 w-full" disabled>Checkout coming soon</Button>
                      )
                    )}
                  </Card>
                );
              })}
            </div>
          </div>

          <Card className="mt-5 p-0">
            <div className="border-b border-slate-100 px-5 py-3.5"><h2 className="font-semibold text-slate-900">Billing history</h2></div>
            {!history || (history.subscriptionPayments.length === 0 && history.billingEvents.length === 0) ? (
              <p className="px-5 py-6 text-sm text-slate-500">
                No subscription payments yet. {sub.devActivationAllowed ? "Dev activations don't create payments — Razorpay Test Mode charges will appear here via webhooks." : "Successful Razorpay subscription charges will appear here."}
              </p>
            ) : (
              <div className="overflow-x-auto px-2 py-2">
                <table className="w-full min-w-[640px]">
                  <thead><tr className="border-b border-slate-100"><Th>Date</Th><Th>Plan</Th><Th>Description</Th><Th>Status</Th><Th className="text-right">Amount</Th></tr></thead>
                  <tbody>
                    {history.subscriptionPayments.map((p) => (
                      <tr key={p.id} className="border-b border-slate-50">
                        <Td>{fmtDate(p.paidAt)}</Td>
                        <Td>{title(p.plan)}</Td>
                        <Td>Subscription payment{p.razorpayPaymentId ? ` · ${p.razorpayPaymentId}` : ""}</Td>
                        <Td><Badge className="bg-emerald-100 text-emerald-800">{p.status}</Badge></Td>
                        <Td className="text-right font-medium text-slate-900">{formatINR(p.amountCents)}</Td>
                      </tr>
                    ))}
                    {history.billingEvents.map((e) => (
                      <tr key={e.id} className="border-b border-slate-50">
                        <Td>{fmtDate(e.createdAt)}</Td>
                        <Td>—</Td>
                        <Td className="font-mono text-xs">{e.eventType}</Td>
                        <Td><Badge className="bg-stone-100 text-stone-600">{e.status}</Badge></Td>
                        <Td className="text-right text-slate-400">—</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-400">
              Payments are verified server-side via Razorpay webhooks (HMAC-signed, idempotent). Plan changes from a browser callback alone are never trusted. Questions? <Link to="/contact" className="font-medium text-brand-700 hover:underline">Contact us</Link>
            </p>
          </Card>
        </>
      )}
    </div>
  );
}

function title(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
