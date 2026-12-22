import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Lock, TrendingUp } from "lucide-react";
import { useDashboard, rangeFor } from "../../lib/hooks";
import { apiGet, ApiClientError } from "../../lib/api";
import { fmtDate, formatINR } from "../../lib/format";
import { Button, Card, ErrorBanner, PageHeader, Spinner, StatCard, Td, Th } from "../../components/ui";
import { cn } from "../../components/cn";

interface Profitability {
  tickets: Array<{ ticketId: string; ticketNumber: string; invoiceCents: number; partsCostCents: number; internalLabourCostCents: number; grossProfitCents: number; completedAt?: string | null }>;
  totalGrossProfitCents: number;
}

export function ReportsPage() {
  const [days, setDays] = useState(30);
  const { data, error, loading } = useDashboard(days);
  const [profit, setProfit] = useState<Profitability | null>(null);
  const [profitError, setProfitError] = useState<string | null>(null);
  const [profitLoading, setProfitLoading] = useState(false);

  useEffect(() => {
    if (!data) return;
    if (!data.profitabilityAvailable) { setProfit(null); return; }
    let cancelled = false;
    setProfitLoading(true);
    const { from, to } = rangeFor(days);
    apiGet<Profitability>(`/api/dashboard/profitability?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .then((d) => { if (!cancelled) { setProfit(d); setProfitError(null); } })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiClientError && e.code === "plan_limit") setProfitError("upgrade");
        else setProfitError(e instanceof Error ? e.message : "Could not load profitability.");
      })
      .finally(() => { if (!cancelled) setProfitLoading(false); });
    return () => { cancelled = true; };
  }, [data, days]);

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle="Operational reporting from your live records, for the selected period."
        actions={
          <div className="flex rounded-lg border border-slate-300 bg-white p-0.5" role="group" aria-label="Date range">
            {[7, 30, 90].map((d) => (
              <button key={d} onClick={() => setDays(d)} className={cn("rounded-md px-3 py-1.5 text-sm font-medium", days === d ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100")}>
                {d}d
              </button>
            ))}
          </div>
        }
      />
      <ErrorBanner message={error} />
      {loading && !data ? <Spinner label="Loading reports…" /> : data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label={`Revenue (${days}d)`} value={formatINR(data.revenueCents)} />
            <StatCard label="Completed repairs" value={data.completedInRange} />
            <StatCard label="Avg turnaround" value={data.avgTurnaroundHours === null ? "—" : `${data.avgTurnaroundHours < 48 ? `${Math.round(data.avgTurnaroundHours)}h` : `${(data.avgTurnaroundHours / 24).toFixed(1)} days`}`} />
            <StatCard label="Outstanding payments" value={formatINR(data.outstandingCents)} />
          </div>

          <Card className="mt-5 p-5">
            <h2 className="font-semibold text-slate-900">Repair profitability <span className="text-sm font-normal text-slate-400">(Pro & Business)</span></h2>
            <p className="mt-1 text-sm text-slate-500">
              Estimated gross profit per completed job = invoice total − parts cost at cost price − internal labour cost recorded on the ticket.
            </p>
            {!data.profitabilityAvailable ? (
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-stone-50 px-4 py-4">
                <Lock className="h-5 w-5 text-slate-400" aria-hidden />
                <p className="flex-1 text-sm text-slate-600">Your current plan includes basic analytics. Upgrade to Pro to see per-job profitability.</p>
                <Link to="/app/billing"><Button>See plans</Button></Link>
              </div>
            ) : profitLoading ? (
              <Spinner label="Calculating profitability…" />
            ) : profitError && profitError !== "upgrade" ? (
              <ErrorBanner message={profitError} />
            ) : profit ? (
              <>
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <StatCard label="Total gross profit" value={formatINR(profit.totalGrossProfitCents)} accent={profit.totalGrossProfitCents >= 0 ? "text-brand-800" : "text-red-700"} />
                  <StatCard label="Jobs analysed" value={profit.tickets.length} />
                  <StatCard label="Avg profit / job" value={profit.tickets.length ? formatINR(Math.round(profit.totalGrossProfitCents / profit.tickets.length)) : "—"} />
                </div>
                {profit.tickets.length === 0 ? (
                  <p className="mt-4 text-sm text-slate-500">No completed repairs in this period yet.</p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[640px]">
                      <thead><tr className="border-b border-slate-100"><Th>Ticket</Th><Th>Completed</Th><Th className="text-right">Invoiced</Th><Th className="text-right">Parts cost</Th><Th className="text-right">Internal labour</Th><Th className="text-right">Gross profit</Th></tr></thead>
                      <tbody>
                        {profit.tickets.map((t) => (
                          <tr key={t.ticketId} className="border-b border-slate-50">
                            <Td><Link className="font-semibold text-brand-700 hover:underline" to={`/app/repairs/${t.ticketId}`}>{t.ticketNumber}</Link></Td>
                            <Td>{fmtDate(t.completedAt)}</Td>
                            <Td className="text-right">{formatINR(t.invoiceCents)}</Td>
                            <Td className="text-right">{formatINR(t.partsCostCents)}</Td>
                            <Td className="text-right">{formatINR(t.internalLabourCostCents)}</Td>
                            <Td className={cn("text-right font-semibold", t.grossProfitCents >= 0 ? "text-brand-800" : "text-red-700")}>{formatINR(t.grossProfitCents)}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : null}
          </Card>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <Card className="p-5">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900"><TrendingUp className="h-5 w-5 text-brand-700" aria-hidden /> Revenue by day ({days}d)</h2>
              <div className="mt-3 space-y-1.5">
                {data.revenueByDay.length === 0 && <p className="text-sm text-slate-500">No payments received in this period.</p>}
                {data.revenueByDay.map((d) => (
                  <div key={d.day} className="flex items-center gap-3 text-sm">
                    <span className="w-24 shrink-0 text-slate-500">{fmtDate(d.day)}</span>
                    <div className="h-2.5 flex-1 rounded-full bg-stone-200">
                      <div className="h-2.5 rounded-full bg-brand-600" style={{ width: `${data.revenueCents > 0 ? Math.max(2, (d.revenueCents / Math.max(1, ...data.revenueByDay.map((x) => x.revenueCents))) * 100) : 0}%` }} />
                    </div>
                    <span className="w-24 shrink-0 text-right font-medium text-slate-700">{formatINR(d.revenueCents)}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="p-5">
              <h2 className="font-semibold text-slate-900">Technician workload</h2>
              <p className="text-sm text-slate-500">Currently open tickets per team member.</p>
              <ul className="mt-3 divide-y divide-slate-100">
                {data.technicianWorkload.map((w) => (
                  <li key={w.technicianId ?? w.technicianName} className="flex items-center justify-between py-2 text-sm">
                    <span className="text-slate-700">{w.technicianName}</span>
                    <span className="font-semibold text-slate-800">{w.openTickets} open</span>
                  </li>
                ))}
                {data.technicianWorkload.length === 0 && <li className="py-2 text-sm text-slate-500">No team members yet.</li>}
              </ul>
              <p className="mt-3 text-xs text-slate-400">Period: {fmtDate(data.range.from)} – {fmtDate(data.range.to)}</p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
