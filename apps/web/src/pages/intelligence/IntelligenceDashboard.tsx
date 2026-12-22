import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Download, LogOut, Wrench } from "lucide-react";
import { Button, Card, ErrorBanner, Field, Input, Spinner, StatCard } from "../../components/ui";
import { apiPost } from "../../lib/api";
import { cn } from "../../components/cn";
import { fmtDate, fmtDateTime, formatINR } from "../../lib/format";
import {
  intelAuditLogs,
  intelDashboard,
  intelExport,
  intelLogout,
  intelMe,
  type IntelStats,
} from "../../lib/intelligence";

const DAY_MS = 24 * 60 * 60 * 1000;

function pct(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return `${(v * 100).toFixed(1)}%`;
}

function deltaText(d: number | null | undefined): string {
  if (d === null || d === undefined) return "—";
  return `${d > 0 ? "+" : ""}${d}%`;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : "Could not load Intelligence data.";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function SeriesBars({ data, format }: { data: any[]; format: (n: number) => string }) {
  if (!data?.length) return <p className="py-8 text-center text-sm text-slate-400">No data in this range yet.</p>;
  const values = data.map((d) => Number(d.count ?? d.revenueCents ?? 0));
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-36 items-stretch gap-[2px]" role="img" aria-label="Daily chart">
      {data.map((d, i) => {
        const v = values[i];
        const showLabel = data.length <= 14 || i % 7 === 0 || i === data.length - 1;
        return (
          <div key={`${d.day}-${i}`} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${d.day}: ${format(v)}`}>
            <div
              className={cn("w-full rounded-t-sm transition-all", v > 0 ? "bg-brand-600/90" : "bg-transparent")}
              style={{ height: v > 0 ? `${Math.max(4, (v / max) * 100)}%` : "0%" }}
            />
            <span className="w-full truncate text-center text-[9px] text-slate-400">{showLabel ? String(d.day).slice(5) : ""}</span>
          </div>
        );
      })}
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function CategoryTable({ title, rows, emptyText }: { title: string; rows: any[]; emptyText: string }) {
  return (
    <Card className="overflow-hidden p-0">
      <div className="border-b border-slate-100 px-4 py-3">
        <h3 className="font-semibold text-slate-900">{title}</h3>
      </div>
      {!rows?.length ? (
        <p className="px-4 py-5 text-sm text-slate-500">{emptyText}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
              <th className="px-4 py-2 font-medium">Category</th>
              <th className="px-4 py-2 text-right font-medium">Count</th>
              <th className="px-4 py-2 text-right font-medium">Organisations</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-slate-50">
                <td className="px-4 py-2 font-medium text-slate-800">{r.label}</td>
                {r.suppressed ? (
                  <td className="px-4 py-2 text-right text-slate-400" colSpan={2}>Suppressed — fewer than 5 organisations</td>
                ) : (
                  <>
                    <td className="px-4 py-2 text-right text-slate-700">{r.count}</td>
                    <td className="px-4 py-2 text-right text-slate-500">{r.organisations}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h2 className="mt-8 mb-3 text-lg font-bold tracking-tight text-slate-900">{children}</h2>;
}

export function IntelligenceDashboardPage() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");
  const [data, setData] = useState<IntelStats | null>(null);
  const [audit, setAudit] = useState<Awaited<ReturnType<typeof intelAuditLogs>>["auditLogs"]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState<number | null>(30);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [report, setReport] = useState("full");
  const [format, setFormat] = useState<"csv" | "xlsx">("csv");
  const [exporting, setExporting] = useState(false);
  const [adminCurrentPassword, setAdminCurrentPassword] = useState("");
  const [adminNewPassword, setAdminNewPassword] = useState("");
  const [adminRecoveryCodes, setAdminRecoveryCodes] = useState<string[] | null>(null);
  const [adminSecurityNotice, setAdminSecurityNotice] = useState<string | null>(null);

  const load = useCallback(async (from: string, to: string) => {
    setLoading(true);
    setError(null);
    try {
      const stats = await intelDashboard(from, to);
      setData(stats);
      setRange({ from, to });
      intelAuditLogs(50).then((d) => setAudit(d.auditLogs)).catch(() => undefined);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    intelMe()
      .then(({ admin }) => {
        if (!admin.ready) {
          navigate("/intelligence/login", { replace: true });
          return;
        }
        setAdminEmail(admin.email);
        setReady(true);
        const to = new Date();
        const from = new Date(to.getTime() - 29 * DAY_MS);
        void load(from.toISOString(), to.toISOString());
      })
      .catch(() => navigate("/intelligence/login", { replace: true }));
  }, [load, navigate]);

  const applyPreset = (days: number) => {
    setPreset(days);
    const to = new Date();
    const from = new Date(to.getTime() - (days - 1) * DAY_MS);
    void load(from.toISOString(), to.toISOString());
  };

  const applyCustom = () => {
    if (!customFrom || !customTo) return;
    setPreset(null);
    void load(`${customFrom}T00:00:00`, `${customTo}T23:59:59`);
  };

  const downloadExport = async () => {
    if (!range) return;
    setExporting(true);
    setError(null);
    try {
      const blob = await intelExport(format, report, range.from, range.to);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `rebench-intelligence-${report}-${range.from.slice(0, 10)}_to_${range.to.slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setExporting(false);
    }
  };

  const logout = async () => {
    try { await intelLogout(); } catch { /* session may already be gone */ }
    navigate("/intelligence/login", { replace: true });
  };

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-100">
        <Spinner label="Checking your administrator session…" />
      </div>
    );
  }

  const p = data?.platform;
  const c = data?.commercial;
  const ind = data?.industry;
  const prod = data?.product;
  const cmp = data?.comparison;

  return (
    <div className="min-h-screen bg-stone-100">
      <header className="bg-ink-900 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-4 sm:px-6">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 shadow-sm">
            <Wrench className="h-5 w-5" aria-hidden />
          </span>
          <div className="leading-tight">
            <p className="flex items-baseline gap-2 text-lg font-bold tracking-tight">
              Rebench Intelligence
              <span className="text-[11px] font-medium text-slate-400">by Aᴷ</span>
            </p>
            <p className="text-xs uppercase tracking-widest text-teal-300">Private platform analytics</p>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-sm text-slate-300 sm:block">{adminEmail}</span>
            <Button variant="outline" onClick={() => void logout()}>
              <LogOut className="h-4 w-4" aria-hidden /> Log out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
        <ErrorBanner message={error} onClose={() => setError(null)} />

        <Card className="mb-4 p-4">
          <h2 className="font-semibold text-slate-900">Administrator recovery controls</h2>
          <p className="mt-1 text-sm text-slate-600">Codes and password recovery are available only in this authenticated admin session. Recovery revokes every Intelligence session.</p>
          {adminSecurityNotice && <p className="mt-2 text-sm text-emerald-700">{adminSecurityNotice}</p>}
          {adminRecoveryCodes && <pre className="my-3 whitespace-pre-wrap rounded bg-slate-100 p-3 font-mono text-sm">{adminRecoveryCodes.join("\n")}</pre>}
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label="Current admin password"><Input type="password" value={adminCurrentPassword} onChange={(e) => setAdminCurrentPassword(e.target.value)} /></Field>
            <Button variant="outline" onClick={async () => { try { const result = await apiPost<{recoveryCodes:string[]}>("/api/intelligence/recovery-codes/regenerate", { currentPassword: adminCurrentPassword }); setAdminRecoveryCodes(result.recoveryCodes); setAdminSecurityNotice("New codes generated once; previous codes were invalidated."); } catch (err) { setError(errMsg(err)); } }}>Regenerate codes</Button>
            <Field label="New password"><Input type="password" minLength={12} value={adminNewPassword} onChange={(e) => setAdminNewPassword(e.target.value)} /></Field>
            <Button onClick={async () => { try { await apiPost("/api/intelligence/recover-password", { currentPassword: adminCurrentPassword, newPassword: adminNewPassword }); setAdminSecurityNotice("Password changed and all sessions revoked. Please sign in again."); await logout(); } catch (err) { setError(errMsg(err)); } }}>Change password & revoke sessions</Button>
          </div>
        </Card>

        <Card className="mb-2 flex flex-wrap items-end gap-3 p-4">
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Range</p>
            <div className="flex rounded-lg border border-slate-300 bg-white p-0.5" role="group" aria-label="Preset date ranges">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  onClick={() => applyPreset(d)}
                  className={cn("rounded-md px-3 py-1.5 text-sm font-medium", preset === d ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100")}
                >
                  {d}d
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm text-slate-600">
              From
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </label>
            <label className="text-sm text-slate-600">
              To
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </label>
            <Button variant="outline" onClick={applyCustom} disabled={!customFrom || !customTo}>Apply custom range</Button>
          </div>
          {data && (
            <p className="ml-auto text-sm text-slate-500">
              {fmtDate(data.range.from)} – {fmtDate(data.range.to)} · generated {fmtDateTime(data.generatedAt)}
            </p>
          )}
        </Card>
        {loading && <Spinner label="Loading platform statistics…" />}

        {data && p && c && (
          <>
            <SectionTitle>Platform growth</SectionTitle>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <StatCard label="Registered users" value={p.totalUsers} />
              <StatCard label="Organisations" value={p.totalOrganisations} />
              <StatCard label="Active orgs (range)" value={p.activeOrganisations} sub="With repair activity" />
              <StatCard label="Daily active users" value={p.dailyActiveUsers} sub="Signed in, last 24h" />
              <StatCard label="Weekly active users" value={p.weeklyActiveUsers} sub="Signed in, last 7d" />
              <StatCard label="Monthly active users" value={p.monthlyActiveUsers} sub="Signed in, last 30d" />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-3">
              <StatCard label="New users (range)" value={p.newUsers} accent="text-brand-800" />
              <StatCard label="New organisations (range)" value={p.newOrganisations} />
              <StatCard
                label="30-day cohort retention"
                value={pct(p.retention.rate)}
                sub={`${p.retention.retainedUsers} of ${p.retention.cohortUsers} prior-cohort users returned`}
              />
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-3">
              <Card className="p-5 lg:col-span-2">
                <h3 className="mb-3 font-semibold text-slate-900">New registrations by day</h3>
                <SeriesBars data={p.registrationsByDay} format={(n) => `${n} users`} />
              </Card>
              <Card className="overflow-hidden p-0">
                <div className="border-b border-slate-100 px-4 py-3"><h3 className="font-semibold text-slate-900">vs previous period</h3></div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="px-4 py-2 font-medium">Metric</th>
                      <th className="px-4 py-2 text-right font-medium">Now</th>
                      <th className="px-4 py-2 text-right font-medium">Before</th>
                      <th className="px-4 py-2 text-right font-medium">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ["New users", cmp.newUsers, (v: number) => String(v)],
                      ["New organisations", cmp.newOrganisations, (v: number) => String(v)],
                      ["Tickets created", cmp.ticketsCreated, (v: number) => String(v)],
                      ["Subscription revenue", cmp.subscriptionRevenueCents, (v: number) => formatINR(v)],
                    ].map(([label, m, fmt]) => (
                      <tr key={label as string} className="border-b border-slate-50">
                        <td className="px-4 py-2 font-medium text-slate-800">{label}</td>
                        <td className="px-4 py-2 text-right">{(fmt as (v: number) => string)(m.current)}</td>
                        <td className="px-4 py-2 text-right text-slate-500">{(fmt as (v: number) => string)(m.previous)}</td>
                        <td className="px-4 py-2 text-right font-medium text-brand-800">{deltaText(m.deltaPct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>

            <SectionTitle>Commercial intelligence</SectionTitle>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <StatCard label="Paying organisations" value={c.payingOrganisations} accent="text-brand-800" />
              <StatCard label="MRR" value={formatINR(c.mrrCents)} sub="Monthly recurring revenue" />
              <StatCard label="ARR" value={formatINR(c.arrCents)} sub="Annual recurring revenue" />
              <StatCard label="Trial→paid conversion" value={pct(c.conversionRate)} sub="Paying / total organisations" />
              <StatCard label="Churn (range)" value={pct(c.churnRate)} sub={`${c.churnedOrganisations} organisation(s) churned`} accent={c.churnRate ? "text-amber-700" : undefined} />
              <StatCard label="Payment failures" value={c.paymentFailures} sub="Provider events in range" accent={c.paymentFailures ? "text-amber-700" : undefined} />
            </div>
            <Card className="mt-4 p-5">
              <h3 className="mb-3 font-semibold text-slate-900">Subscription distribution</h3>
              <ul className="space-y-2">
                {c.distribution.map((d: { plan: string; organisations: number }) => {
                  const total = Math.max(1, c.distribution.reduce((s: number, x: { organisations: number }) => s + x.organisations, 0));
                  return (
                    <li key={d.plan}>
                      <div className="flex items-center justify-between text-sm">
                        <span className="capitalize text-slate-600">{d.plan}</span>
                        <span className="font-semibold text-slate-800">{d.organisations}</span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-stone-200">
                        <div className="h-2 rounded-full bg-brand-600" style={{ width: `${(d.organisations / total) * 100}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-sm text-slate-500">
                Subscription revenue collected in range: <span className="font-semibold text-slate-800">{formatINR(c.subscriptionRevenueCents)}</span>
              </p>
            </Card>

            <SectionTitle>Repair industry intelligence</SectionTitle>
            <p className="mb-3 text-sm text-slate-500">
              Anonymised benchmarking from <span className="font-semibold text-slate-700">{data.privacy.optedInOrganisations}</span> opted-in
              organisation(s) only. Categories contributed by fewer than {data.privacy.suppressionThreshold} organisations are suppressed.{" "}
              {data.privacy.note}
            </p>
            {ind?.status !== "ok" ? (
              <Card className="p-6">
                <p className="font-medium text-slate-800">Not enough opted-in organisations yet</p>
                <p className="mt-1 text-sm text-slate-500">
                  Industry statistics stay hidden (empty state) until at least {data.privacy.suppressionThreshold} organisations have opted in to
                  anonymised benchmarking. No values are estimated or fabricated.
                </p>
              </Card>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <StatCard label="Completion rate" value={pct(ind.completionRate)} sub={`${ind.ticketsCompleted} of ${ind.ticketsCreated} created`} />
                  <StatCard label="Avg turnaround" value={ind.averageTurnaroundHours === null ? "—" : `${ind.averageTurnaroundHours}h`} sub="Receipt to completion" />
                  <StatCard label="Avg billed / invoice" value={ind.averageBilledCents === null ? "—" : formatINR(ind.averageBilledCents)} sub="Opted-in organisations" />
                  <StatCard label="Warranty claims" value={ind.warrantyClaimCount ?? 0} sub="Repeat repairs under warranty" />
                </div>
                <div className="mt-4 grid gap-5 lg:grid-cols-2">
                  <CategoryTable title="Most commonly repaired device categories" rows={ind.deviceCategories} emptyText="No repairs recorded in this range." />
                  <CategoryTable title="Common fault categories (from reported problems)" rows={ind.faultCategories} emptyText="No fault reports recorded in this range." />
                  <CategoryTable title="Commonly replaced component categories" rows={ind.replacedComponents} emptyText="No parts applied in this range." />
                  <CategoryTable title="Warranty claim trend by month" rows={ind.warrantyClaimsByMonth} emptyText="No warranty-window repeat repairs in this range." />
                </div>
              </>
            )}

            <SectionTitle>Product intelligence</SectionTitle>
            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="overflow-hidden p-0 lg:col-span-2">
                <div className="border-b border-slate-100 px-4 py-3"><h3 className="font-semibold text-slate-900">Most frequently used features</h3></div>
                {prod.featureUsage.length === 0 ? (
                  <p className="px-4 py-5 text-sm text-slate-500">No recorded feature activity in this range.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                        <th className="px-4 py-2 font-medium">Feature</th>
                        <th className="px-4 py-2 text-right font-medium">Events</th>
                        <th className="px-4 py-2 text-right font-medium">Organisations</th>
                        <th className="px-4 py-2 text-right font-medium">Adoption</th>
                      </tr>
                    </thead>
                    <tbody>
                      {prod.featureUsage.map((f: { feature: string; events: number; organisations: number; adoptionRate: number }) => (
                        <tr key={f.feature} className="border-b border-slate-50">
                          <td className="px-4 py-2 font-medium text-slate-800">{f.feature}</td>
                          <td className="px-4 py-2 text-right">{f.events}</td>
                          <td className="px-4 py-2 text-right">{f.organisations}</td>
                          <td className="px-4 py-2 text-right">{pct(f.adoptionRate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
              <div className="space-y-5">
                <Card className="p-5">
                  <h3 className="font-semibold text-slate-900">Processing errors (range)</h3>
                  <p className="mt-2 text-sm text-slate-600">Failed notifications: <span className="font-semibold">{prod.processingErrors.failedNotifications}</span></p>
                  <p className="text-sm text-slate-600">Payment/provider failures: <span className="font-semibold">{prod.processingErrors.paymentFailures}</span></p>
                </Card>
                <Card className="p-5">
                  <h3 className="font-semibold text-slate-900">Application performance</h3>
                  <p className="mt-1 text-xs text-slate-400">In-process counters since API boot ({fmtDateTime(prod.performance.startedAt)}).</p>
                  <p className="mt-2 text-sm text-slate-600">Requests: <span className="font-semibold">{prod.performance.requests}</span></p>
                  <p className="text-sm text-slate-600">5xx errors: <span className="font-semibold">{prod.performance.errors5xx}</span></p>
                  <p className="text-sm text-slate-600">Avg duration: <span className="font-semibold">{prod.performance.avgDurationMs} ms</span></p>
                  <p className="text-sm text-slate-600">Uptime: <span className="font-semibold">{Math.round(prod.performance.uptimeSeconds / 60)} min</span></p>
                </Card>
                <Card className="p-5">
                  <h3 className="font-semibold text-slate-900">Customer feedback</h3>
                  <p className="mt-1 text-sm text-slate-500">{prod.feedback.note}</p>
                </Card>
              </div>
            </div>

            <SectionTitle>Trends</SectionTitle>
            <div className="grid gap-5 lg:grid-cols-2">
              <Card className="p-5">
                <h3 className="mb-3 font-semibold text-slate-900">Tickets created by day</h3>
                <SeriesBars data={data.trends.ticketsByDay} format={(n) => `${n} tickets`} />
              </Card>
              <Card className="p-5">
                <h3 className="mb-3 font-semibold text-slate-900">Subscription revenue by day</h3>
                <SeriesBars data={data.trends.subscriptionRevenueByDay} format={(n) => formatINR(n)} />
              </Card>
            </div>

            <SectionTitle>Research & exports</SectionTitle>
            <Card className="p-5">
              <p className="max-w-3xl text-sm text-slate-500">
                Exports contain aggregated totals and category counts only — no organisation names, invoices, customer contacts or device identifiers.
                Industry rows from fewer than {data.privacy.suppressionThreshold} organisations are suppressed. Every export is recorded in the audit log below.
              </p>
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="text-sm text-slate-600">
                  Report
                  <select value={report} onChange={(e) => setReport(e.target.value)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm">
                    <option value="full">Full report</option>
                    <option value="platform">Platform growth</option>
                    <option value="commercial">Commercial</option>
                    <option value="industry">Industry benchmarking</option>
                    <option value="product">Product intelligence</option>
                  </select>
                </label>
                <label className="text-sm text-slate-600">
                  Format
                  <select value={format} onChange={(e) => setFormat(e.target.value as "csv" | "xlsx")} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm">
                    <option value="csv">CSV</option>
                    <option value="xlsx">XLSX</option>
                  </select>
                </label>
                <Button onClick={() => void downloadExport()} loading={exporting} disabled={!range}>
                  <Download className="h-4 w-4" aria-hidden /> Download export
                </Button>
              </div>
            </Card>

            <SectionTitle>Administrator audit log</SectionTitle>
            <Card className="overflow-hidden p-0">
              {audit.length === 0 ? (
                <p className="px-4 py-5 text-sm text-slate-500">No Intelligence audit events yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                        <th className="px-4 py-2 font-medium">When</th>
                        <th className="px-4 py-2 font-medium">Action</th>
                        <th className="px-4 py-2 font-medium">IP</th>
                      </tr>
                    </thead>
                    <tbody>
                      {audit.map((a) => (
                        <tr key={a.id} className="border-b border-slate-50">
                          <td className="whitespace-nowrap px-4 py-2 text-slate-500">{fmtDateTime(a.createdAt)}</td>
                          <td className="px-4 py-2 font-medium text-slate-800">{a.action}</td>
                          <td className="px-4 py-2 text-slate-500">{a.ipAddress ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </>
        )}

        <p className="mt-8 pb-2 text-center text-xs text-slate-400">Rebench Intelligence · A product by Aᴷ</p>
      </main>
    </div>
  );
}
