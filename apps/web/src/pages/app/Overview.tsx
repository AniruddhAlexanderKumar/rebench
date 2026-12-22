import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, Clock3, IndianRupee, PackageCheck, ReceiptText, Wrench } from "lucide-react";
import { TICKET_STATUS_LABELS } from "@rebench/shared";
import { useDashboard } from "../../lib/hooks";
import { fmtDate, formatINR, titleCase } from "../../lib/format";
import { Badge, Button, Card, EmptyState, ErrorBanner, PageHeader, Spinner, StatCard } from "../../components/ui";
import { cn } from "../../components/cn";

function BarChart({ data, format }: { data: Array<{ label: string; value: number }>; format: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  if (!data.length) return <p className="py-6 text-center text-sm text-slate-400">No data in this range yet.</p>;
  return (
    <div className="flex h-40 items-stretch gap-1.5" role="img" aria-label="Bar chart">
      {data.map((d, idx) => {
        const showLabel = data.length <= 14 || idx % 7 === 0 || idx === data.length - 1;
        return (
          <div key={`${d.label}-${idx}`} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${d.label}: ${format(d.value)}`}>
            <div
              className={cn("w-full rounded-t-md transition-all", d.value > 0 ? "bg-brand-600/90" : "bg-transparent")}
              style={{ height: d.value > 0 ? `${Math.max(4, (d.value / max) * 100)}%` : "0%" }}
            />
            <span className="w-full truncate text-center text-[10px] text-slate-400">{showLabel ? d.label : "\u00A0"}</span>
          </div>
        );
      })}
    </div>
  );
}

export function OverviewPage() {
  const [days, setDays] = useState(30);
  const { data, error, loading } = useDashboard(days);

  // The API returns only days that had payments; expand to the full selected
  // range so zero-revenue days render as empty columns instead of the single
  // revenue day stretching across the whole chart.
  const revenueByDay = new Map((data?.revenueByDay ?? []).map((d) => [d.day.slice(0, 10), d.revenueCents]));
  const endRaw = data?.range.to?.slice(0, 10);
  const end = endRaw && !Number.isNaN(Date.parse(`${endRaw}T00:00:00Z`)) ? new Date(`${endRaw}T00:00:00Z`) : new Date();
  const revenueSeries = Array.from({ length: days }, (_, i) => {
    const dt = new Date(end);
    dt.setUTCDate(end.getUTCDate() - (days - 1 - i));
    const day = dt.toISOString().slice(0, 10);
    return { label: day.slice(5), value: revenueByDay.get(day) ?? 0 };
  });

  return (
    <div>
      <PageHeader
        title="Overview"
        subtitle="Live numbers from your workshop records — nothing here is sample data."
        actions={
          <>
            <div className="flex rounded-lg border border-slate-300 bg-white p-0.5" role="group" aria-label="Date range">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  onClick={() => setDays(d)}
                  className={cn("rounded-md px-3 py-1.5 text-sm font-medium", days === d ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100")}
                >
                  {d}d
                </button>
              ))}
            </div>
            <Link to="/app/repairs?new=1"><Button><Wrench className="h-4 w-4" aria-hidden /> New repair</Button></Link>
          </>
        }
      />
      <ErrorBanner message={error} />
      {loading && !data ? (
        <Spinner label="Loading your workshop numbers…" />
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Active repairs" value={data.activeTickets} sub="Not yet completed" />
            <StatCard label={`Completed (${days}d)`} value={data.completedInRange} />
            <StatCard label={`Revenue (${days}d)`} value={formatINR(data.revenueCents)} accent="text-brand-800" />
            <StatCard label="Outstanding" value={formatINR(data.outstandingCents)} sub="On issued invoices" accent={data.outstandingCents > 0 ? "text-amber-700" : undefined} />
            <StatCard label="Quotes awaiting approval" value={data.pendingQuotations} />
            <StatCard
              label="Avg turnaround"
              value={data.avgTurnaroundHours === null ? "—" : `${data.avgTurnaroundHours < 48 ? `${Math.round(data.avgTurnaroundHours)}h` : `${(data.avgTurnaroundHours / 24).toFixed(1)}d`}`}
              sub="Receipt to completion"
            />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-3">
            <Card className="p-5 lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-semibold text-slate-900">Revenue by day</h2>
                <span className="flex items-center gap-1 text-xs text-slate-400"><IndianRupee className="h-3.5 w-3.5" aria-hidden /> payments received</span>
              </div>
              <BarChart
                data={revenueSeries}
                format={(n) => formatINR(n)}
              />
            </Card>

            <Card className="p-5">
              <h2 className="mb-3 font-semibold text-slate-900">Tickets by status</h2>
              {data.ticketsByStatus.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-400">No tickets yet.</p>
              ) : (
                <ul className="space-y-2">
                  {data.ticketsByStatus.map((s) => {
                    const total = data.ticketsByStatus.reduce((a, b) => a + b.count, 0) || 1;
                    return (
                      <li key={s.status}>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-slate-600">{TICKET_STATUS_LABELS[s.status as keyof typeof TICKET_STATUS_LABELS] ?? titleCase(s.status)}</span>
                          <span className="font-semibold text-slate-800">{s.count}</span>
                        </div>
                        <div className="mt-1 h-2 rounded-full bg-stone-200">
                          <div className="h-2 rounded-full bg-brand-600" style={{ width: `${(s.count / total) * 100}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <Link to="/app/repairs" className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
                Open repair board <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </Card>
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <Card className="p-5">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                <PackageCheck className="h-5 w-5 text-brand-700" aria-hidden /> Low-stock alerts
              </h2>
              {data.lowStockItems.length === 0 ? (
                <p className="mt-3 flex items-center gap-2 text-sm text-slate-500"><CheckMark /> Everything is above its minimum stock level.</p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {data.lowStockItems.map((i) => (
                    <li key={i.id} className="flex items-center justify-between py-2.5 text-sm">
                      <div>
                        <p className="font-medium text-slate-800">{i.name}</p>
                        <p className="text-xs text-slate-400">{i.sku ?? "No SKU"} · suggested reorder: {i.suggestedReorderQty}</p>
                      </div>
                      <Badge className={i.quantity === 0 ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}>
                        {i.quantity} left (min {i.minStock})
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="p-5">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                <Clock3 className="h-5 w-5 text-brand-700" aria-hidden /> Technician workload
              </h2>
              {data.technicianWorkload.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No staff yet — invite your team from the Employees page.</p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {data.technicianWorkload.map((w) => (
                    <li key={w.technicianId ?? w.technicianName} className="flex items-center justify-between py-2.5 text-sm">
                      <div>
                        <p className="font-medium text-slate-800">{w.technicianName}</p>
                        <p className="text-xs text-slate-400">{titleCase(w.role)}</p>
                      </div>
                      <Badge className="bg-teal-50 text-teal-800">{w.openTickets} open</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <Link to="/app/quotations" className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm font-medium text-slate-700 shadow-sm hover:border-brand-600">
              <ReceiptText className="h-5 w-5 text-brand-700" aria-hidden /> Quotations awaiting approval: {data.pendingQuotations}
            </Link>
            <Link to="/app/invoices" className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm font-medium text-slate-700 shadow-sm hover:border-brand-600">
              <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden /> Outstanding: {formatINR(data.outstandingCents)}
            </Link>
            <Link to="/app/reports" className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm font-medium text-slate-700 shadow-sm hover:border-brand-600">
              <ArrowRight className="h-5 w-5 text-brand-700" aria-hidden /> Reports{data.profitabilityAvailable ? " & profitability" : ""} · {fmtDate(data.range.from)} – {fmtDate(data.range.to)}
            </Link>
          </div>
        </>
      ) : (
        <EmptyState title="No data yet" body="Create your first repair ticket and this dashboard will fill with real numbers." />
      )}
    </div>
  );
}

function CheckMark() {
  return (
    <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
      <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
