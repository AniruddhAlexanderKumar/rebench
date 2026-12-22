import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Download, FileText, Plus } from "lucide-react";
import { computeTotals } from "@rebench/shared";
import { apiGet, apiPatch, apiPost, downloadFile } from "../../lib/api";
import type { Customer, InventoryItem, Quotation, Ticket } from "../../lib/types";
import { editableLinesToApi, emptyLine, LinesEditor, linesFromApi, type EditableLine } from "../../components/LineItems";
import { fmtDate, formatINR, rupeesToCents, statusTone, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, Input, Modal, PageHeader, Select, Spinner, Td, Textarea, Th } from "../../components/ui";

const QUOTE_STATUSES = ["draft", "sent", "approved", "rejected", "expired", "converted", "superseded"];

export function QuotationsPage() {
  const { can } = useAuth();
  const [quotes, setQuotes] = useState<Quotation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<Quotation | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ quotations: Quotation[] }>(`/api/quotations?limit=200${status ? `&status=${status}` : ""}`);
      setQuotes(d.quotations);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load quotations.");
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div>
      <PageHeader
        title="Quotations"
        subtitle="Estimates that become invoices only after recorded customer approval."
        actions={can("quote:create") ? <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" aria-hidden /> New quotation</Button> : undefined}
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <div className="mb-4 max-w-xs">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {QUOTE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </Select>
      </div>

      {loading ? <Spinner label="Loading quotations…" /> : quotes.length === 0 ? (
        <EmptyState title="No quotations yet" body="Create an estimate from a repair ticket — labour, parts, taxes and discounts included." action={can("quote:create") ? <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" aria-hidden /> New quotation</Button> : undefined} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[760px]">
            <thead><tr className="border-b border-slate-100"><Th>Number</Th><Th>Ticket</Th><Th>Status</Th><Th>Revision</Th><Th>Valid until</Th><Th className="text-right">Total</Th><Th>Created</Th></tr></thead>
            <tbody>
              {quotes.map((qq) => (
                <tr key={qq.id} className="border-b border-slate-50 hover:bg-stone-50">
                  <Td><button className="font-semibold text-brand-700 hover:underline" onClick={() => setSelected(qq)}>{qq.number}</button></Td>
                  <Td>{qq.ticketId ? <Link to={`/app/repairs/${qq.ticketId}`} className="text-brand-700 hover:underline">Open ticket</Link> : "—"}</Td>
                  <Td><Badge className={statusTone(qq.status)}>{titleCase(qq.status)}</Badge></Td>
                  <Td>{qq.revisionNumber}</Td>
                  <Td>{fmtDate(qq.validUntil)}</Td>
                  <Td className="text-right font-semibold text-slate-900">{formatINR(qq.totalCents)}</Td>
                  <Td>{fmtDate(qq.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <QuoteFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={async () => { setCreateOpen(false); await load(); }}
      />
      {selected && (
        <QuoteDetailModal
          quote={selected}
          onClose={() => setSelected(null)}
          onChanged={async () => { await load(); }}
          setError={setError}
        />
      )}
    </div>
  );
}

function useQuoteFormData(open: boolean) {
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

function QuoteFormModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => Promise<void> }) {
  const { me } = useAuth();
  const { customers, tickets, items } = useQuoteFormData(open);
  const [form, setForm] = useState({ customerId: "", ticketId: "", discount: "", taxRateBps: String(me?.organisation.taxRateBps ?? 1800), validUntil: "", notes: "" });
  const [lines, setLines] = useState<EditableLine[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setForm({ customerId: "", ticketId: "", discount: "", taxRateBps: String(me?.organisation.taxRateBps ?? 1800), validUntil: "", notes: "" });
      setLines([emptyLine()]);
      setError(null);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const preview = useMemo(() => {
    const apiLines = editableLinesToApi(lines);
    return computeTotals(apiLines, rupeesToCents(form.discount) || 0, Number(form.taxRateBps) || 0);
  }, [lines, form.discount, form.taxRateBps]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const apiLines = editableLinesToApi(lines);
    if (!apiLines.length) { setError("Add at least one line with a description."); return; }
    if (!form.customerId && !form.ticketId) { setError("Select a customer (or a ticket, which carries the customer)."); return; }
    setBusy(true); setError(null);
    try {
      await apiPost("/api/quotations", {
        customerId: form.customerId || undefined,
        ticketId: form.ticketId || undefined,
        lines: apiLines,
        discountCents: rupeesToCents(form.discount) || 0,
        taxRateBps: Number(form.taxRateBps) || 0,
        validUntil: form.validUntil ? new Date(form.validUntil).toISOString() : undefined,
        notes: form.notes.trim() || null,
      });
      await onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create quotation.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New quotation" wide>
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
              {tickets.filter((t) => !["completed", "cancelled"].includes(t.status)).map((t) => (
                <option key={t.id} value={t.id}>{t.number} — {t.customer?.name ?? ""}</option>
              ))}
            </Select>
          </Field>
          <Field label="Discount (₹)"><Input type="number" min={0} step="0.01" value={form.discount} onChange={(e) => setForm({ ...form, discount: e.target.value })} /></Field>
          <Field label="Tax rate (%)" hint="Configured rate pre-filled; edit for this document.">
            <Input type="number" min={0} step="0.01" value={(Number(form.taxRateBps) / 100).toString()} onChange={(e) => setForm({ ...form, taxRateBps: String(Math.round((Number(e.target.value) || 0) * 100)) })} />
          </Field>
          <Field label="Valid until"><Input type="date" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} /></Field>
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Lines</p>
          <LinesEditor lines={lines} setLines={setLines} items={items} />
        </div>
        <div className="rounded-xl bg-stone-50 p-4 text-sm">
          <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{formatINR(preview.subtotalCents)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Discount</span><span>− {formatINR(preview.discountCents)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Tax</span><span>{formatINR(preview.taxCents)}</span></div>
          <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900"><span>Total</span><span>{formatINR(preview.totalCents)}</span></div>
          <p className="mt-1 text-xs text-slate-400">Totals are recalculated on the server when you save.</p>
        </div>
        <Field label="Notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Create draft quotation</Button>
        </div>
      </form>
    </Modal>
  );
}

function QuoteDetailModal({ quote, onClose, onChanged, setError }: {
  quote: Quotation; onClose: () => void; onChanged: () => Promise<void>; setError: (m: string | null) => void;
}) {
  const { can } = useAuth();
  const [detail, setDetail] = useState<Quotation | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [approveForm, setApproveForm] = useState({ method: "in_person", name: "" });
  const [editing, setEditing] = useState(false);
  const [lines, setLines] = useState<EditableLine[]>([emptyLine()]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const { items: formItems } = useQuoteFormData(true);
  useEffect(() => { setItems(formItems); }, [formItems]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ quotation: Quotation }>(`/api/quotations/${quote.id}`);
      setDetail(d.quotation);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load quotation.");
    } finally {
      setLoading(false);
    }
  }, [quote.id, setError]);

  useEffect(() => { void load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    try {
      await fn();
      await load();
      await onChanged();
      after?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  if (!detail && loading) {
    return (
      <Modal open onClose={onClose} title={`Quotation ${quote.number}`} wide>
        <Spinner label="Loading quotation…" />
      </Modal>
    );
  }
  if (!detail) return null;

  const saveLines = async () => {
    const apiLines = editableLinesToApi(lines);
    if (!apiLines.length) { setError("Add at least one line."); return; }
    await act(() => apiPatch(`/api/quotations/${detail.id}`, { lines: apiLines }), () => setEditing(false));
  };

  return (
    <Modal open onClose={onClose} title={`Quotation ${detail.number}`} wide>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Badge className={statusTone(detail.status)}>{titleCase(detail.status)}</Badge>
        <span className="text-sm text-slate-500">Revision {detail.revisionNumber}{detail.validUntil ? ` · valid until ${fmtDate(detail.validUntil)}` : ""}</span>
        {detail.approvedAt && <span className="text-sm text-emerald-700">Approved by {detail.approvedByName} ({(detail.approvedMethod ?? "").replace("_", " ")}) on {fmtDate(detail.approvedAt)}</span>}
      </div>

      {editing ? (
        <div className="space-y-3">
          <LinesEditor lines={lines} setLines={setLines} items={items} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
            <Button loading={busy} onClick={() => void saveLines()}>Save lines</Button>
          </div>
        </div>
      ) : (
        <>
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
          {detail.notes && <p className="mt-3 text-sm text-slate-600">{detail.notes}</p>}
        </>
      )}

      <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
        <Button variant="outline" onClick={() => void downloadFile(`/api/quotations/${detail.id}/pdf`, `${detail.number}.pdf`)}>
          <Download className="h-4 w-4" aria-hidden /> PDF
        </Button>
        {detail.ticketId && (
          <Link to={`/app/repairs/${detail.ticketId}`} className="inline-flex items-center rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Open ticket
          </Link>
        )}
        {["draft", "rejected"].includes(detail.status) && can("quote:send") && (
          <Button loading={busy} onClick={() => void act(() => apiPost(`/api/quotations/${detail.id}/send`, {}))}>Send to customer</Button>
        )}
        {["draft", "rejected"].includes(detail.status) && can("quote:update") && !editing && (
          <Button variant="outline" onClick={() => { setLines(linesFromApi(detail.lines)); setEditing(true); }}>Edit lines</Button>
        )}
        {detail.status === "sent" && can("quote:approve") && (
          <span className="inline-flex flex-wrap items-center gap-2">
            <Select className="w-36" value={approveForm.method} onChange={(e) => setApproveForm({ ...approveForm, method: e.target.value })} aria-label="Approval method">
              <option value="in_person">In person</option>
              <option value="phone">By phone</option>
              <option value="email">By email</option>
              <option value="customer_portal">Tracking page</option>
            </Select>
            <Input className="w-44" placeholder="Approved by (name)" value={approveForm.name} onChange={(e) => setApproveForm({ ...approveForm, name: e.target.value })} aria-label="Approved by name" />
            <Button
              loading={busy}
              disabled={!approveForm.name.trim()}
              onClick={() => void act(() => apiPost(`/api/quotations/${detail.id}/approve`, { method: approveForm.method, approvedByName: approveForm.name.trim() }))}
            >
              Record approval
            </Button>
            <Button variant="outline" loading={busy} onClick={() => void act(() => apiPost(`/api/quotations/${detail.id}/reject`, {}))}>Record rejection</Button>
          </span>
        )}
        {detail.status === "approved" && can("quote:convert") && (
          <Button loading={busy} onClick={() => void act(() => apiPost(`/api/quotations/${detail.id}/convert-to-invoice`, {}))}>
            <FileText className="h-4 w-4" aria-hidden /> Convert to invoice
          </Button>
        )}
        {detail.status !== "converted" && detail.status !== "superseded" && can("quote:update") && (
          <Button variant="ghost" loading={busy} onClick={() => void act(() => apiPost(`/api/quotations/${detail.id}/revise`, {}))}>Create revision</Button>
        )}
      </div>
      <p className="mt-2 text-xs text-slate-400">Approval is never assumed: it is recorded with the customer's name, method and timestamp.</p>
    </Modal>
  );
}
