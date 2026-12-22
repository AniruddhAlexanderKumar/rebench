import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Download, Plus } from "lucide-react";
import { computeTotals } from "@rebench/shared";
import { apiGet, apiPost, downloadFile } from "../../lib/api";
import type { Customer, InventoryItem, Invoice, Ticket } from "../../lib/types";
import { editableLinesToApi, emptyLine, LinesEditor, type EditableLine } from "../../components/LineItems";
import { fmtDate, formatINR, rupeesToCents, statusTone, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, Input, Modal, PageHeader, Select, Spinner, Td, Textarea, Th } from "../../components/ui";

const INVOICE_STATUSES = ["draft", "issued", "partially_paid", "paid", "overdue", "void", "refunded"];
const METHODS = ["cash", "card", "upi", "bank_transfer", "other"] as const;

export function InvoicesPage() {
  const { can } = useAuth();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ invoices: Invoice[] }>(`/api/invoices?limit=200${status ? `&status=${status}` : ""}`);
      setInvoices(d.invoices);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load invoices.");
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div>
      <PageHeader
        title="Invoices"
        subtitle="Itemised INR invoices with partial payments, refunds and live balances."
        actions={can("invoice:create") ? <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" aria-hidden /> New invoice</Button> : undefined}
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <div className="mb-4 max-w-xs">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {INVOICE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </Select>
      </div>

      {loading ? <Spinner label="Loading invoices…" /> : invoices.length === 0 ? (
        <EmptyState title="No invoices yet" body="Convert an approved quotation into an invoice, or create one manually." action={can("invoice:create") ? <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" aria-hidden /> New invoice</Button> : undefined} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[800px]">
            <thead><tr className="border-b border-slate-100"><Th>Number</Th><Th>Ticket</Th><Th>Status</Th><Th className="text-right">Total</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance</Th><Th>Issued</Th></tr></thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id} className="border-b border-slate-50 hover:bg-stone-50">
                  <Td><button className="font-semibold text-brand-700 hover:underline" onClick={() => setSelected(inv)}>{inv.number}</button></Td>
                  <Td>{inv.ticketId ? <Link to={`/app/repairs/${inv.ticketId}`} className="text-brand-700 hover:underline">Open ticket</Link> : "—"}</Td>
                  <Td><Badge className={statusTone(inv.status)}>{titleCase(inv.status)}</Badge></Td>
                  <Td className="text-right font-medium text-slate-900">{formatINR(inv.totalCents)}</Td>
                  <Td className="text-right text-slate-600">{formatINR(inv.amountPaidCents)}</Td>
                  <Td className="text-right font-semibold text-slate-900">{formatINR(Math.max(0, inv.totalCents - inv.amountPaidCents))}</Td>
                  <Td>{fmtDate(inv.issuedAt ?? inv.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <InvoiceFormModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={async () => { setCreateOpen(false); await load(); }} />
      {selected && <InvoiceDetailModal invoice={selected} onClose={() => setSelected(null)} onChanged={load} setError={setError} />}
    </div>
  );
}

function useFormRefs(open: boolean) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  useEffect(() => {
    if (!open) return;
    Promise.all([
      apiGet<{ customers: Customer[] }>("/api/customers?limit=200").catch(() => ({ customers: [] })),
      apiGet<{ tickets: Ticket[] }>("/api/tickets?limit=200").catch(() => ({ tickets: [] })),
      apiGet<{ items: InventoryItem[] }>("/api/inventory/items?limit=200").catch(() => ({ items: [] })),
    ]).then(([c, t, i]) => { setCustomers(c.customers); setTickets(t.tickets); setItems(i.items); });
  }, [open]);
  return { customers, tickets, items };
}

function TotalsPreview({ lines, discount, taxRateBps }: { lines: EditableLine[]; discount: string; taxRateBps: string }) {
  const totals = useMemo(
    () => computeTotals(editableLinesToApi(lines), rupeesToCents(discount) || 0, Number(taxRateBps) || 0),
    [lines, discount, taxRateBps],
  );
  return (
    <div className="rounded-xl bg-stone-50 p-4 text-sm">
      <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{formatINR(totals.subtotalCents)}</span></div>
      <div className="flex justify-between"><span className="text-slate-500">Discount</span><span>− {formatINR(totals.discountCents)}</span></div>
      <div className="flex justify-between"><span className="text-slate-500">Tax</span><span>{formatINR(totals.taxCents)}</span></div>
      <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900"><span>Total</span><span>{formatINR(totals.totalCents)}</span></div>
      <p className="mt-1 text-xs text-slate-400">Recalculated on the server when saved.</p>
    </div>
  );
}

function InvoiceFormModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => Promise<void> }) {
  const { me } = useAuth();
  const { customers, tickets, items } = useFormRefs(open);
  const defaultTax = String(me?.organisation.taxRateBps ?? 1800);
  const [form, setForm] = useState({ customerId: "", ticketId: "", discount: "", taxRateBps: defaultTax, dueAt: "", notes: "", issue: true });
  const [lines, setLines] = useState<EditableLine[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setForm({ customerId: "", ticketId: "", discount: "", taxRateBps: defaultTax, dueAt: "", notes: "", issue: true });
      setLines([emptyLine()]);
      setError(null);
    }
  }, [open, defaultTax]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const apiLines = editableLinesToApi(lines);
    if (!apiLines.length) { setError("Add at least one line."); return; }
    if (!form.customerId && !form.ticketId) { setError("Select a customer (or a ticket)."); return; }
    setBusy(true); setError(null);
    try {
      await apiPost("/api/invoices", {
        customerId: form.customerId || undefined,
        ticketId: form.ticketId || undefined,
        lines: apiLines,
        discountCents: rupeesToCents(form.discount) || 0,
        taxRateBps: Number(form.taxRateBps) || 0,
        dueAt: form.dueAt ? new Date(form.dueAt).toISOString() : undefined,
        notes: form.notes.trim() || null,
        issueImmediately: form.issue,
      });
      await onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create invoice.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New invoice" wide>
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Customer">
            <Select value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
              <option value="">Select customer…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Repair ticket (optional)">
            <Select value={form.ticketId} onChange={(e) => setForm({ ...form, ticketId: e.target.value })}>
              <option value="">Not linked</option>
              {tickets.map((t) => <option key={t.id} value={t.id}>{t.number} — {t.customer?.name ?? ""}</option>)}
            </Select>
          </Field>
          <Field label="Discount (₹)"><Input type="number" min={0} step="0.01" value={form.discount} onChange={(e) => setForm({ ...form, discount: e.target.value })} /></Field>
          <Field label="Tax rate (%)"><Input type="number" min={0} step="0.01" value={(Number(form.taxRateBps) / 100).toString()} onChange={(e) => setForm({ ...form, taxRateBps: String(Math.round((Number(e.target.value) || 0) * 100)) })} /></Field>
          <Field label="Due date"><Input type="date" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
            <input type="checkbox" checked={form.issue} onChange={(e) => setForm({ ...form, issue: e.target.checked })} className="h-4 w-4 rounded border-slate-300 accent-teal-700" />
            Issue immediately (otherwise saved as draft)
          </label>
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Lines</p>
          <LinesEditor lines={lines} setLines={setLines} items={items} />
        </div>
        <TotalsPreview lines={lines} discount={form.discount} taxRateBps={form.taxRateBps} />
        <Field label="Notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Create invoice</Button>
        </div>
      </form>
    </Modal>
  );
}

function InvoiceDetailModal({ invoice, onClose, onChanged, setError }: {
  invoice: Invoice; onClose: () => void; onChanged: () => Promise<void>; setError: (m: string | null) => void;
}) {
  const { can } = useAuth();
  const [detail, setDetail] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [payForm, setPayForm] = useState({ amount: "", method: "cash" as string, reference: "" });
  const [refundForm, setRefundForm] = useState({ amount: "", method: "upi" as string, reason: "" });
  const [mode, setMode] = useState<"payment" | "refund">("payment");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ invoice: Invoice }>(`/api/invoices/${invoice.id}`);
      setDetail(d.invoice);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load invoice.");
    } finally {
      setLoading(false);
    }
  }, [invoice.id, setError]);

  useEffect(() => { void load(); }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  if (loading && !detail) {
    return <Modal open onClose={onClose} title={`Invoice ${invoice.number}`} wide><Spinner label="Loading invoice…" /></Modal>;
  }
  if (!detail) return null;

  const balance = Math.max(0, detail.totalCents - detail.amountPaidCents);
  const payable = ["issued", "partially_paid", "overdue"].includes(detail.status);

  return (
    <Modal open onClose={onClose} title={`Invoice ${detail.number}`} wide>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Badge className={statusTone(detail.status)}>{titleCase(detail.status)}</Badge>
        <span className="text-sm text-slate-500">
          Total {formatINR(detail.totalCents)} · Paid {formatINR(detail.amountPaidCents)} · Balance <strong className="text-slate-800">{formatINR(balance)}</strong>
          {detail.dueAt ? ` · Due ${fmtDate(detail.dueAt)}` : ""}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-100">
        <table className="w-full min-w-[520px]">
          <thead><tr className="border-b border-slate-100"><Th>Description</Th><Th>Type</Th><Th className="text-right">Qty</Th><Th className="text-right">Unit</Th><Th className="text-right">Amount</Th></tr></thead>
          <tbody>
            {(detail.lines ?? []).map((l, i) => (
              <tr key={l.id ?? i} className="border-b border-slate-50">
                <Td>{l.description}</Td><Td>{titleCase(l.kind)}</Td><Td className="text-right">{l.qty}</Td>
                <Td className="text-right">{formatINR(l.unitPriceCents)}</Td>
                <Td className="text-right">{formatINR(l.qty * l.unitPriceCents)}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{formatINR(detail.subtotalCents)}</span></div>
        <div className="flex justify-between"><span className="text-slate-500">Discount</span><span>− {formatINR(detail.discountCents)}</span></div>
        <div className="flex justify-between"><span className="text-slate-500">Tax ({(detail.taxRateBps / 100).toFixed(2).replace(/\.?0+$/, "")}%)</span><span>{formatINR(detail.taxCents)}</span></div>
        <div className="flex justify-between border-t border-slate-100 pt-1.5 text-base font-bold text-slate-900"><span>Total</span><span>{formatINR(detail.totalCents)}</span></div>
      </div>

      <div className="mt-5 border-t border-slate-100 pt-4">
        <h3 className="font-semibold text-slate-900">Payments & refunds</h3>
        {(detail.payments ?? []).length === 0 ? (
          <p className="mt-1 text-sm text-slate-500">No payments recorded yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
            {(detail.payments ?? []).map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="text-slate-600">{fmtDate(p.paidAt)} · {titleCase(p.method)}{p.reference ? ` · ${p.reference}` : ""}{p.notes ? ` · ${p.notes}` : ""}</span>
                <span className={p.type === "refund" ? "font-semibold text-purple-700" : "font-semibold text-emerald-700"}>
                  {p.type === "refund" ? "−" : "+"}{formatINR(p.amountCents)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {payable && can("payment:create") && (
        <div className="mt-4 rounded-xl bg-stone-50 p-4">
          <div className="mb-3 flex gap-2" role="group" aria-label="Payment or refund">
            <button type="button" onClick={() => setMode("payment")} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${mode === "payment" ? "bg-brand-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>Record payment</button>
            {can("payment:refund") && (
              <button type="button" onClick={() => setMode("refund")} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${mode === "refund" ? "bg-purple-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>Record refund</button>
            )}
          </div>
          {mode === "payment" ? (
            <form
              className="grid gap-3 sm:grid-cols-[1fr_140px_1fr_auto] sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                const amountCents = rupeesToCents(payForm.amount);
                if (!amountCents || amountCents <= 0) { setError("Enter a payment amount."); return; }
                void act(() => apiPost(`/api/invoices/${detail.id}/payments`, { amountCents, method: payForm.method, reference: payForm.reference.trim() || null }));
                setPayForm({ amount: "", method: "cash", reference: "" });
              }}
            >
              <Field label="Amount (₹)"><Input required type="number" min={0} step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} placeholder={cents(balance)} /></Field>
              <Field label="Method">
                <Select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                  {METHODS.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}
                </Select>
              </Field>
              <Field label="Reference (optional)"><Input value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} /></Field>
              <Button type="submit" loading={busy}>Record</Button>
            </form>
          ) : (
            <form
              className="grid gap-3 sm:grid-cols-[1fr_140px_1fr_auto] sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                const amountCents = rupeesToCents(refundForm.amount);
                if (!amountCents) { setError("Enter a refund amount."); return; }
                void act(() => apiPost(`/api/invoices/${detail.id}/refunds`, { amountCents, method: refundForm.method, reason: refundForm.reason.trim() }));
                setRefundForm({ amount: "", method: "upi", reason: "" });
              }}
            >
              <Field label="Amount (₹)"><Input required type="number" min={0} step="0.01" value={refundForm.amount} onChange={(e) => setRefundForm({ ...refundForm, amount: e.target.value })} /></Field>
              <Field label="Method">
                <Select value={refundForm.method} onChange={(e) => setRefundForm({ ...refundForm, method: e.target.value })}>
                  {METHODS.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}
                </Select>
              </Field>
              <Field label="Reason"><Input required value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} /></Field>
              <Button type="submit" variant="danger" loading={busy}>Refund</Button>
            </form>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
        <Button variant="outline" onClick={() => void downloadFile(`/api/invoices/${detail.id}/pdf`, `${detail.number}.pdf`)}>
          <Download className="h-4 w-4" aria-hidden /> Invoice PDF
        </Button>
        {detail.ticketId && (
          <Link to={`/app/repairs/${detail.ticketId}`} className="inline-flex items-center rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Open ticket
          </Link>
        )}
        {detail.status === "draft" && can("invoice:issue") && (
          <Button loading={busy} onClick={() => void act(() => apiPost(`/api/invoices/${detail.id}/issue`, {}))}>Issue invoice</Button>
        )}
        {["draft", "issued"].includes(detail.status) && detail.amountPaidCents === 0 && can("invoice:update") && (
          <Button variant="danger" loading={busy} onClick={() => { if (window.confirm("Void this invoice?")) void act(() => apiPost(`/api/invoices/${detail.id}/void`, {})); }}>Void invoice</Button>
        )}
      </div>
    </Modal>
  );
}

function cents(c: number): string {
  return (c / 100).toFixed(2);
}

export function PaymentsPage() {
  const [payments, setPayments] = useState<Array<import("../../lib/types").Payment>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ payments: Array<import("../../lib/types").Payment> }>("/api/payments?limit=200")
      .then((d) => setPayments(d.payments))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load payments."))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <PageHeader title="Payments" subtitle="Every payment and refund recorded across your invoices, newest first." />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {loading ? <Spinner label="Loading payments…" /> : payments.length === 0 ? (
        <EmptyState title="No payments recorded yet" body="Payments appear here as soon as you record them against an invoice." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[720px]">
            <thead><tr className="border-b border-slate-100"><Th>Date</Th><Th>Invoice</Th><Th>Customer</Th><Th>Type</Th><Th>Method</Th><Th className="text-right">Amount</Th></tr></thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id} className="border-b border-slate-50 hover:bg-stone-50">
                  <Td>{fmtDate(p.paidAt)}</Td>
                  <Td className="font-medium text-slate-900">{p.invoice?.number ?? "—"}</Td>
                  <Td>{p.customer?.name ?? "—"}</Td>
                  <Td><Badge className={p.type === "refund" ? "bg-purple-100 text-purple-800" : "bg-emerald-100 text-emerald-800"}>{titleCase(p.type)}</Badge></Td>
                  <Td>{titleCase(p.method)}{p.reference ? <span className="block text-xs text-slate-400">{p.reference}</span> : null}</Td>
                  <Td className={`text-right font-semibold ${p.type === "refund" ? "text-purple-700" : "text-emerald-700"}`}>
                    {p.type === "refund" ? "−" : "+"}{formatINR(p.amountCents)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
