import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle, Camera, Check, Copy, FileText, KeyRound, NotebookPen, Package,
  ReceiptText, RotateCcw, Send, ShieldCheck,
} from "lucide-react";
import {
  ALLOWED_TRANSITIONS, TICKET_PRIORITIES, TICKET_STATUS_LABELS, type TicketStatus,
} from "@rebench/shared";
import { apiDelete, apiGet, apiPatch, apiPost, fetchObjectUrl } from "../../lib/api";
import type { InventoryItem, TicketDetail as TicketDetailData } from "../../lib/types";
import { centsToRupeesInput, fmtDate, fmtDateTime, formatINR, priorityTone, rupeesToCents, statusTone, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Badge, Button, Card, ErrorBanner, Field, Input, PageHeader, Select, Spinner, Td, Textarea, Th } from "../../components/ui";

export function RepairDetailPage() {
  const { id } = useParams();
  const { can, me } = useAuth();
  const [data, setData] = useState<TicketDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const d = await apiGet<TicketDetailData>(`/api/tickets/${id}`);
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load this ticket.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  if (loading && !data) return <Spinner label="Loading ticket…" />;
  if (!data) {
    return (
      <div>
        <ErrorBanner message={error ?? "Ticket not found."} />
        <Link to="/app/repairs" className="text-sm font-semibold text-brand-700 hover:underline">← Back to repairs</Link>
      </div>
    );
  }

  const { ticket, customer, device, technician } = data;
  const role = me?.user.role;

  return (
    <div>
      <Link to="/app/repairs" className="text-sm font-semibold text-brand-700 hover:underline">← All repairs</Link>
      <PageHeader
        title={`Repair ${ticket.number}`}
        subtitle={`${customer?.name ?? "Customer"} · ${[device?.manufacturer, device?.model].filter(Boolean).join(" ") || device?.type || "Device"}`}
        actions={<Badge className={statusTone(ticket.status)}>{TICKET_STATUS_LABELS[ticket.status]}</Badge>}
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />

      {data.warrantyRepeat && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <strong>Warranty repeat visit:</strong> this device was repaired on ticket {data.warrantyRepeat.previousTicketNumber},
            with warranty cover until {fmtDate(data.warrantyRepeat.warrantyExpiresAt)}.
          </span>
        </div>
      )}
      {ticket.status === "completed" && ticket.warrantyExpiresAt && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>Completed {fmtDate(ticket.completedAt)} · warranty cover until <strong>{fmtDate(ticket.warrantyExpiresAt)}</strong>.</span>
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <StatusCard data={data} reload={load} setError={setError} canStatus={can("ticket:status")} role={role} />
          <PartsCard data={data} reload={load} setError={setError} canParts={can("ticket:parts")} />
          <DetailsCard data={data} reload={load} setError={setError} canUpdate={can("ticket:update")} canSeeInternal={role === "owner" || role === "manager"} />
          <NotesCard data={data} reload={load} setError={setError} canNotes={can("ticket:notes")} />
          <PhotosCard data={data} reload={load} setError={setError} canPhotos={can("ticket:photos") || can("ticket:read")} />

          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Status history</h2>
            <ol className="mt-3 space-y-3">
              {data.history.map((h) => (
                <li key={h.id} className="flex gap-3 text-sm">
                  <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600" aria-hidden />
                  <div>
                    <p className="text-slate-800">
                      {h.fromStatus ? `${TICKET_STATUS_LABELS[h.fromStatus]} → ` : ""}<strong>{TICKET_STATUS_LABELS[h.toStatus]}</strong>
                    </p>
                    <p className="text-xs text-slate-400">{fmtDateTime(h.createdAt)}{h.notes ? ` · ${h.notes}` : ""}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>

          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Device history</h2>
            <p className="text-sm text-slate-500">All repairs for this device ({data.deviceHistory.length}).</p>
            <ul className="mt-3 divide-y divide-slate-100">
              {data.deviceHistory.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <Link to={`/app/repairs/${t.id}`} className="font-semibold text-brand-700 hover:underline">{t.number}</Link>
                  <span className="flex-1 text-slate-600">{t.reportedProblem}</span>
                  <Badge className={statusTone(t.status)}>{TICKET_STATUS_LABELS[t.status]}</Badge>
                  <span className="text-xs text-slate-400">{fmtDate(t.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Customer & device</h2>
            <dl className="mt-3 space-y-2.5 text-sm">
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Customer</dt>
                <dd>{customer ? <Link className="font-medium text-brand-700 hover:underline" to={`/app/customers/${customer.id}`}>{customer.name}</Link> : "—"}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Contact</dt>
                <dd className="text-slate-600">{[customer?.phone, customer?.email].filter(Boolean).join(" · ") || "—"}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Device</dt>
                <dd className="text-slate-600">
                  {[device?.manufacturer, device?.model].filter(Boolean).join(" ") || device?.type}
                  {device?.serialNumber ? <span className="block text-xs text-slate-400">Serial {device.serialNumber}</span> : null}
                </dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Reported problem</dt>
                <dd className="text-slate-700">{ticket.reportedProblem}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Priority</dt>
                <dd><Badge className={priorityTone(ticket.priority)}>{titleCase(ticket.priority)}</Badge></dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Technician</dt>
                <dd className="text-slate-700">{technician?.name ?? "Unassigned"}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Estimated completion</dt>
                <dd className="text-slate-700">{fmtDate(ticket.estimatedCompletionAt)}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Received</dt>
                <dd className="text-slate-700">{fmtDateTime(ticket.createdAt)}</dd></div>
            </dl>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-semibold text-slate-900"><FileText className="h-5 w-5 text-brand-700" aria-hidden /> Quotations</h2>
            {data.quotations.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No quotations for this repair yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {data.quotations.map((qq) => (
                  <li key={qq.id} className="flex items-center justify-between py-2 text-sm">
                    <Link to="/app/quotations" className="font-semibold text-brand-700 hover:underline">{qq.number}</Link>
                    <span className="text-slate-600">{formatINR(qq.totalCents)}</span>
                    <Badge className={statusTone(qq.status)}>{titleCase(qq.status)}</Badge>
                  </li>
                ))}
              </ul>
            )}
            <h2 className="mt-5 flex items-center gap-2 font-semibold text-slate-900"><ReceiptText className="h-5 w-5 text-brand-700" aria-hidden /> Invoices</h2>
            {data.invoices.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No invoices yet — convert an approved quotation to create one.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {data.invoices.map((inv) => (
                  <li key={inv.id} className="flex items-center justify-between py-2 text-sm">
                    <Link to="/app/invoices" className="font-semibold text-brand-700 hover:underline">{inv.number}</Link>
                    <span className="text-slate-600">{formatINR(inv.totalCents - inv.amountPaidCents)} due</span>
                    <Badge className={statusTone(inv.status)}>{titleCase(inv.status)}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <TrackingCard data={data} reload={load} setError={setError} canManage={can("ticket:tracking")} />
        </div>
      </div>
    </div>
  );
}

function StatusCard({ data, reload, setError, canStatus, role }: {
  data: TicketDetailData; reload: () => Promise<void>; setError: (m: string | null) => void;
  canStatus: boolean; role?: string;
}) {
  const ticket = data.ticket;
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const allowed = ALLOWED_TRANSITIONS[ticket.status];
  const visible = allowed.filter((to) => {
    if (role === "receptionist") {
      return (ticket.status === "received" && to === "awaiting_diagnosis") || (ticket.status === "ready_for_collection" && to === "completed");
    }
    if (to === "cancelled") return role === "owner" || role === "manager";
    return true;
  });

  const move = async (status: TicketStatus) => {
    setBusy(status); setError(null);
    try {
      await apiPost(`/api/tickets/${ticket.id}/status`, { status, notes: notes.trim() || undefined });
      setNotes("");
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change status.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="p-5">
      <h2 className="font-semibold text-slate-900">Move this repair</h2>
      {ticket.status === "completed" || ticket.status === "cancelled" ? (
        <p className="mt-2 text-sm text-slate-500">This ticket is {ticket.status} and can no longer move.</p>
      ) : !canStatus ? (
        <p className="mt-2 text-sm text-slate-500">Your role cannot change ticket status.</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {visible.map((s) => (
              <Button
                key={s}
                variant={s === "cancelled" ? "danger" : s === "completed" ? "primary" : "outline"}
                loading={busy === s}
                onClick={() => void move(s)}
              >
                {s === "cancelled" ? "Cancel ticket" : `Move to ${TICKET_STATUS_LABELS[s]}`}
              </Button>
            ))}
            {visible.length === 0 && <p className="text-sm text-slate-500">No transitions are available to your role from here.</p>}
          </div>
          <div className="mt-3">
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional note for this status change (recorded in history)…" aria-label="Status change note" />
          </div>
          {role !== "receptionist" && (ticket.status === "received" || ticket.status === "ready_for_collection") && (
            <p className="mt-1 text-xs text-slate-400">Cancelling a ticket returns all applied parts to stock automatically.</p>
          )}
        </>
      )}
    </Card>
  );
}

function PartsCard({ data, reload, setError, canParts }: {
  data: TicketDetailData; reload: () => Promise<void>; setError: (m: string | null) => void; canParts: boolean;
}) {
  const ticket = data.ticket;
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [form, setForm] = useState({ itemId: "", qty: "1" });
  const [busy, setBusy] = useState(false);
  const idempotencyKey = useRef(crypto.randomUUID());
  const terminal = ticket.status === "completed" || ticket.status === "cancelled";

  useEffect(() => {
    apiGet<{ items: InventoryItem[] }>("/api/inventory/items?limit=200")
      .then((d) => setItems(d.items))
      .catch(() => undefined);
  }, []);

  const apply = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await apiPost(`/api/tickets/${ticket.id}/parts`, {
        inventoryItemId: form.itemId,
        qty: Number(form.qty),
        idempotencyKey: idempotencyKey.current,
      });
      idempotencyKey.current = crypto.randomUUID();
      setForm({ itemId: "", qty: "1" });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not apply part.");
    } finally {
      setBusy(false);
    }
  };

  const returnPart = async (partId: string) => {
    setBusy(true); setError(null);
    try {
      await apiPost(`/api/tickets/${ticket.id}/parts/${partId}/return`, {});
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not return part.");
    } finally {
      setBusy(false);
    }
  };

  const appliedCost = data.parts.filter((p) => p.status === "applied").reduce((s, p) => s + p.qty * p.unitCostCents, 0);

  return (
    <Card className="p-5">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900"><Package className="h-5 w-5 text-brand-700" aria-hidden /> Parts used on this repair</h2>
      <p className="text-sm text-slate-500">Applying a part deducts stock immediately (transactionally). Parts cost so far: <strong>{formatINR(appliedCost)}</strong></p>
      {data.parts.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No parts applied yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px]">
            <thead><tr className="border-b border-slate-100"><Th>Item</Th><Th>Qty</Th><Th>Unit cost</Th><Th>Status</Th><Th /></tr></thead>
            <tbody>
              {data.parts.map((p) => (
                <tr key={p.id} className="border-b border-slate-50">
                  <Td>{p.itemNameSnapshot} {p.skuSnapshot ? <span className="text-xs text-slate-400">({p.skuSnapshot})</span> : null}</Td>
                  <Td>{p.qty}</Td>
                  <Td>{formatINR(p.unitCostCents)}</Td>
                  <Td><Badge className={statusTone(p.status)}>{titleCase(p.status)}</Badge></Td>
                  <Td className="text-right">
                    {canParts && p.status === "applied" && !terminal && (
                      <Button variant="outline" onClick={() => void returnPart(p.id)} loading={busy}>
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Return to stock
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canParts && !terminal && (
        <form onSubmit={apply} className="mt-4 grid items-end gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_120px_auto]">
          <Field label="Inventory item">
            <Select required value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })}>
              <option value="">Select item…</option>
              {items.map((i) => <option key={i.id} value={i.id}>{i.name} — {i.quantity} in stock</option>)}
            </Select>
          </Field>
          <Field label="Qty"><Input required type="number" min={1} step={1} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></Field>
          <Button type="submit" loading={busy}>Apply part</Button>
        </form>
      )}
      {terminal && <p className="mt-3 text-xs text-slate-400">Parts can no longer be changed on a {ticket.status} ticket.</p>}
    </Card>
  );
}

function DetailsCard({ data, reload, setError, canUpdate, canSeeInternal }: {
  data: TicketDetailData; reload: () => Promise<void>; setError: (m: string | null) => void;
  canUpdate: boolean; canSeeInternal: boolean;
}) {
  const ticket = data.ticket;
  const [employees, setEmployees] = useState<Array<{ id: string; name: string }>>([]);
  const [form, setForm] = useState({
    priority: ticket.priority,
    technicianId: ticket.assignedTechnicianId ?? "",
    estCost: ticket.estimatedCostCents != null ? centsToRupeesInput(ticket.estimatedCostCents) : "",
    estDate: ticket.estimatedCompletionAt ? ticket.estimatedCompletionAt.slice(0, 10) : "",
    warrantyMonths: String(ticket.warrantyMonths),
    internalLabour: centsToRupeesInput(ticket.internalLabourCostCents),
    problem: ticket.reportedProblem,
    condition: ticket.conditionNotes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    apiGet<{ employees: Array<{ id: string; name: string }> }>("/api/employees/assignable")
      .then((d) => setEmployees(d.employees))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setForm({
      priority: ticket.priority,
      technicianId: ticket.assignedTechnicianId ?? "",
      estCost: ticket.estimatedCostCents != null ? centsToRupeesInput(ticket.estimatedCostCents) : "",
      estDate: ticket.estimatedCompletionAt ? ticket.estimatedCompletionAt.slice(0, 10) : "",
      warrantyMonths: String(ticket.warrantyMonths),
      internalLabour: centsToRupeesInput(ticket.internalLabourCostCents),
      problem: ticket.reportedProblem,
      condition: ticket.conditionNotes ?? "",
    });
  }, [ticket.id, ticket.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setSaved(false);
    try {
      await apiPatch(`/api/tickets/${ticket.id}`, {
        priority: form.priority,
        assignedTechnicianId: form.technicianId || null,
        estimatedCostCents: form.estCost === "" ? null : rupeesToCents(form.estCost),
        estimatedCompletionAt: form.estDate ? new Date(form.estDate).toISOString() : null,
        warrantyMonths: Number(form.warrantyMonths),
        ...(canSeeInternal ? { internalLabourCostCents: rupeesToCents(form.internalLabour) || 0 } : {}),
        reportedProblem: form.problem,
        conditionNotes: form.condition.trim() || null,
      });
      setSaved(true);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <h2 className="font-semibold text-slate-900">Ticket details</h2>
      <form onSubmit={submit} className="mt-3 space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Priority">
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} disabled={!canUpdate}>
              {TICKET_PRIORITIES.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}
            </Select>
          </Field>
          <Field label="Technician">
            <Select value={form.technicianId} onChange={(e) => setForm({ ...form, technicianId: e.target.value })} disabled={!canUpdate}>
              <option value="">Unassigned</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </Select>
          </Field>
          <Field label="Warranty (months)">
            <Select value={form.warrantyMonths} onChange={(e) => setForm({ ...form, warrantyMonths: e.target.value })} disabled={!canUpdate}>
              {[0, 1, 3, 6, 12].map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
          </Field>
          <Field label="Estimated cost (₹)"><Input type="number" min={0} step="0.01" value={form.estCost} onChange={(e) => setForm({ ...form, estCost: e.target.value })} disabled={!canUpdate} placeholder="Optional" /></Field>
          <Field label="Estimated completion"><Input type="date" value={form.estDate} onChange={(e) => setForm({ ...form, estDate: e.target.value })} disabled={!canUpdate} /></Field>
          {canSeeInternal && (
            <Field label="Internal labour cost (₹)" hint="For profitability reporting. Not shown to customers.">
              <Input type="number" min={0} step="0.01" value={form.internalLabour} onChange={(e) => setForm({ ...form, internalLabour: e.target.value })} />
            </Field>
          )}
        </div>
        <Field label="Reported problem"><Textarea rows={2} value={form.problem} onChange={(e) => setForm({ ...form, problem: e.target.value })} disabled={!canUpdate} /></Field>
        <Field label="Condition notes"><Textarea rows={2} value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })} disabled={!canUpdate} placeholder="Visible scratches, accessories received, etc." /></Field>
        {canUpdate && (
          <div className="flex items-center gap-3">
            <Button type="submit" loading={busy}>Save changes</Button>
            {saved && <span className="flex items-center gap-1 text-sm text-emerald-700"><Check className="h-4 w-4" aria-hidden /> Saved</span>}
          </div>
        )}
      </form>
    </Card>
  );
}

function NotesCard({ data, reload, setError, canNotes }: {
  data: TicketDetailData; reload: () => Promise<void>; setError: (m: string | null) => void; canNotes: boolean;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await apiPost(`/api/tickets/${data.ticket.id}/notes`, { body: body.trim() });
      setBody("");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add note.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900"><NotebookPen className="h-5 w-5 text-brand-700" aria-hidden /> Internal notes</h2>
      <p className="text-sm text-slate-500">Staff-only. Customers never see these on the tracking page.</p>
      <ul className="mt-3 space-y-2.5">
        {data.notes.map((n) => (
          <li key={n.id} className="rounded-xl bg-stone-50 px-3.5 py-2.5 text-sm text-slate-700">
            {n.body}
            <span className="block text-xs text-slate-400">{fmtDateTime(n.createdAt)}</span>
          </li>
        ))}
        {data.notes.length === 0 && <li className="text-sm text-slate-400">No internal notes yet.</li>}
      </ul>
      {canNotes && (
        <form onSubmit={submit} className="mt-4 flex gap-2">
          <Textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add an internal note…" required aria-label="Internal note" />
          <Button type="submit" loading={busy} className="self-start"><Send className="h-4 w-4" aria-hidden /> Add</Button>
        </form>
      )}
    </Card>
  );
}

function PhotoThumb({ ticketId, photo }: { ticketId: string; photo: TicketDetailData["photos"][number] }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    fetchObjectUrl(`/api/tickets/${ticketId}/photos/${photo.id}/download`)
      .then((u) => { objectUrl = u; if (alive) setUrl(u); })
      .catch(() => undefined);
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [ticketId, photo.id]);
  return url ? (
    <img src={url} alt={photo.fileName} className="h-28 w-full rounded-xl border border-slate-200 object-cover" />
  ) : (
    <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-slate-300 text-xs text-slate-400">{photo.fileName}</div>
  );
}

function PhotosCard({ data, reload, setError, canPhotos }: {
  data: TicketDetailData; reload: () => Promise<void>; setError: (m: string | null) => void; canPhotos: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError(null);
    try {
      const fd = new FormData();
      fd.append("photo", file);
      const res = await fetch(`/api/tickets/${data.ticket.id}/photos`, { method: "POST", credentials: "include", body: fd });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? "Upload failed.");
      }
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900"><Camera className="h-5 w-5 text-brand-700" aria-hidden /> Device photos</h2>
        {canPhotos && (
          <>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} aria-label="Upload photo" />
            <Button variant="outline" loading={busy} onClick={() => fileRef.current?.click()}>Upload photo</Button>
          </>
        )}
      </div>
      {data.photos.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No photos yet. Damage photos protect you and the customer.</p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {data.photos.map((p) => <PhotoThumb key={p.id} ticketId={data.ticket.id} photo={p} />)}
        </div>
      )}
      <p className="mt-2 text-xs text-slate-400">JPEG, PNG or WebP, up to 5 MB.</p>
    </Card>
  );
}

function TrackingCard({ data, reload, setError, canManage }: {
  data: TicketDetailData; reload: () => Promise<void>; setError: (m: string | null) => void; canManage: boolean;
}) {
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setBusy(true); setError(null);
    try {
      const res = await apiPost<{ token: string; path: string; expiresAt: string }>(`/api/tickets/${data.ticket.id}/tracking-token`, { expiresDays: 30 });
      setLink(`${window.location.origin}${res.path}`);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create tracking link.");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true); setError(null);
    try {
      await apiDelete(`/api/tickets/${data.ticket.id}/tracking-token`);
      setLink(null);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not revoke link.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Copy failed — select and copy the link manually.");
    }
  };

  return (
    <Card className="border-brand-100 p-5">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900"><KeyRound className="h-5 w-5 text-brand-700" aria-hidden /> Customer tracking link</h2>
      <p className="mt-1 text-sm text-slate-500">
        Share this private link with the customer. It shows repair status, approved quotes and invoices — never internal notes. Links expire and can be revoked.
      </p>
      {!canManage ? (
        <p className="mt-3 text-sm text-slate-500">Your role cannot manage tracking links.</p>
      ) : link ? (
        <div className="mt-3 space-y-2">
          <div className="flex gap-2">
            <Input readOnly value={link} aria-label="Tracking link" onFocus={(e) => e.target.select()} />
            <Button variant="outline" onClick={() => void copy()}>{copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} {copied ? "Copied" : "Copy"}</Button>
          </div>
          <p className="text-xs text-amber-700">Save this now — the full link is shown only once. Creating a new link replaces the old one.</p>
          <Button variant="outline" onClick={() => void create()} loading={busy}>Create new link</Button>
        </div>
      ) : data.hasTrackingToken ? (
        <div className="mt-3 space-y-2">
          <p className="flex items-center gap-1.5 text-sm text-emerald-700"><Check className="h-4 w-4" aria-hidden /> Active link{data.trackingExpiresAt ? ` (expires ${fmtDate(data.trackingExpiresAt)})` : ""}</p>
          <div className="flex gap-2">
            <Button onClick={() => void create()} loading={busy}>Replace link</Button>
            <Button variant="danger" onClick={() => void revoke()} loading={busy}>Revoke</Button>
          </div>
        </div>
      ) : (
        <Button className="mt-3" onClick={() => void create()} loading={busy}>Create tracking link</Button>
      )}
    </Card>
  );
}
