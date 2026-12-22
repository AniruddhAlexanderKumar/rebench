import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { TICKET_STATUS_LABELS } from "@rebench/shared";
import { apiDelete, apiGet } from "../../lib/api";
import type { Customer, Device, Invoice, Quotation, Ticket } from "../../lib/types";
import { fmtDate, formatINR, statusTone, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Badge, Button, Card, ErrorBanner, PageHeader, Spinner, Td, Th } from "../../components/ui";

interface Profile {
  customer: Customer;
  devices: Device[];
  tickets: Ticket[];
  quotations: Quotation[];
  invoices: Invoice[];
  outstandingCents: number;
  warranties: Array<{ ticketId: string; ticketNumber: string; warrantyExpiresAt: string; active: boolean }>;
  repeatDevices: Array<{ device: Device; completedRepairs: number }>;
}

export function CustomerDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const [data, setData] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      setData(await apiGet<Profile>(`/api/customers/${id}/profile`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load this customer.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  if (loading && !data) return <Spinner label="Loading customer profile…" />;
  if (!data) {
    return (
      <div>
        <ErrorBanner message={error ?? "Customer not found."} />
        <Link to="/app/customers" className="text-sm font-semibold text-brand-700 hover:underline">← All customers</Link>
      </div>
    );
  }

  const { customer } = data;
  const deleteCustomer = async () => {
    if (!window.confirm(`Delete customer ${customer.name}? Their records will be removed from lists.`)) return;
    try {
      await apiDelete(`/api/customers/${customer.id}`);
      window.location.href = "/app/customers";
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete customer.");
    }
  };

  return (
    <div>
      <Link to="/app/customers" className="text-sm font-semibold text-brand-700 hover:underline">← All customers</Link>
      <PageHeader
        title={customer.name}
        subtitle={[customer.phone, customer.email].filter(Boolean).join(" · ") || "No contact details on file"}
        actions={can("customer:delete") ? <Button variant="danger" onClick={() => void deleteCustomer()}>Delete customer</Button> : undefined}
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card className="p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Devices</p><p className="mt-1 text-2xl font-bold text-slate-900">{data.devices.length}</p></Card>
        <Card className="p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Repairs</p><p className="mt-1 text-2xl font-bold text-slate-900">{data.tickets.length}</p></Card>
        <Card className="p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Outstanding</p><p className="mt-1 text-2xl font-bold text-slate-900">{formatINR(data.outstandingCents)}</p></Card>
        <Card className="p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Active warranties</p><p className="mt-1 text-2xl font-bold text-slate-900">{data.warranties.filter((w) => w.active).length}</p></Card>
      </div>

      {data.repeatDevices.length > 0 && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" aria-hidden /> Repeat-repair devices</p>
          <ul className="mt-1 list-disc pl-5">
            {data.repeatDevices.map((r) => (
              <li key={r.device.id}>
                {[r.device.manufacturer, r.device.model].filter(Boolean).join(" ") || r.device.type} — {r.completedRepairs} completed repairs
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Repair history</h2>
            {data.tickets.length === 0 ? <p className="mt-2 text-sm text-slate-500">No repairs yet for this customer.</p> : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px]">
                  <thead><tr className="border-b border-slate-100"><Th>Ticket</Th><Th>Device</Th><Th>Problem</Th><Th>Status</Th><Th>Date</Th></tr></thead>
                  <tbody>
                    {data.tickets.map((t) => {
                      const dev = data.devices.find((d) => d.id === t.deviceId);
                      return (
                        <tr key={t.id} className="border-b border-slate-50">
                          <Td><Link to={`/app/repairs/${t.id}`} className="font-semibold text-brand-700 hover:underline">{t.number}</Link></Td>
                          <Td>{dev ? ([dev.manufacturer, dev.model].filter(Boolean).join(" ") || dev.type) : "—"}</Td>
                          <Td>{t.reportedProblem}</Td>
                          <Td><Badge className={statusTone(t.status)}>{TICKET_STATUS_LABELS[t.status]}</Badge></Td>
                          <Td>{fmtDate(t.createdAt)}</Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Quotations & invoices</h2>
            <div className="mt-3 grid gap-5 sm:grid-cols-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-700">Quotations</h3>
                {data.quotations.length === 0 ? <p className="mt-1.5 text-sm text-slate-500">None yet.</p> : (
                  <ul className="mt-1.5 divide-y divide-slate-100">
                    {data.quotations.map((qq) => (
                      <li key={qq.id} className="flex items-center justify-between py-2 text-sm">
                        <Link to="/app/quotations" className="font-semibold text-brand-700 hover:underline">{qq.number}</Link>
                        <span className="text-slate-600">{formatINR(qq.totalCents)}</span>
                        <Badge className={statusTone(qq.status)}>{titleCase(qq.status)}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-700">Invoices</h3>
                {data.invoices.length === 0 ? <p className="mt-1.5 text-sm text-slate-500">None yet.</p> : (
                  <ul className="mt-1.5 divide-y divide-slate-100">
                    {data.invoices.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between py-2 text-sm">
                        <Link to="/app/invoices" className="font-semibold text-brand-700 hover:underline">{inv.number}</Link>
                        <span className="text-slate-600">{formatINR(Math.max(0, inv.totalCents - inv.amountPaidCents))} due</span>
                        <Badge className={statusTone(inv.status)}>{titleCase(inv.status)}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Devices</h2>
            {data.devices.length === 0 ? <p className="mt-2 text-sm text-slate-500">No devices registered.</p> : (
              <ul className="mt-2 divide-y divide-slate-100">
                {data.devices.map((d) => (
                  <li key={d.id} className="py-2.5 text-sm">
                    <p className="font-medium text-slate-800">{[d.manufacturer, d.model].filter(Boolean).join(" ") || d.type}</p>
                    <p className="text-xs text-slate-400">{titleCase(d.type)}{d.serialNumber ? ` · ${d.serialNumber}` : ""}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-semibold text-slate-900"><ShieldCheck className="h-5 w-5 text-brand-700" aria-hidden /> Warranty records</h2>
            {data.warranties.length === 0 ? <p className="mt-2 text-sm text-slate-500">No completed repairs with warranty.</p> : (
              <ul className="mt-2 divide-y divide-slate-100">
                {data.warranties.map((w) => (
                  <li key={w.ticketId} className="flex items-center justify-between py-2.5 text-sm">
                    <Link to={`/app/repairs/${w.ticketId}`} className="font-semibold text-brand-700 hover:underline">{w.ticketNumber}</Link>
                    <span className="text-slate-600">until {fmtDate(w.warrantyExpiresAt)}</span>
                    <Badge className={w.active ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-600"}>{w.active ? "Active" : "Expired"}</Badge>
                  </li>
                ))}
              </ul>
            )}
            {customer.address && <p className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-600"><span className="font-medium text-slate-800">Address:</span> {customer.address}</p>}
            {customer.notes && <p className="mt-1 text-sm text-slate-600"><span className="font-medium text-slate-800">Notes:</span> {customer.notes}</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
