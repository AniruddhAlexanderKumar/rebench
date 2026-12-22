import { useCallback, useEffect, useMemo, useState, type DragEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { KanbanSquare, Plus, Search, Table2 } from "lucide-react";
import {
  ALLOWED_TRANSITIONS, TICKET_PRIORITIES, TICKET_STATUSES, TICKET_STATUS_LABELS,
} from "@rebench/shared";
import { apiGet, apiPost } from "../../lib/api";
import type { Customer, Device, Employee, Ticket } from "../../lib/types";
import { fmtDate, formatINR, priorityTone, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import {
  Badge, Button, Card, EmptyState, ErrorBanner, Field, Input, Modal, PageHeader,
  Select, Spinner, Td, Th,
} from "../../components/ui";

export function RepairsPage() {
  const { can, me } = useAuth();
  const [params] = useSearchParams();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"kanban" | "table">("kanban");
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [techFilter, setTechFilter] = useState("");
  const [employees, setEmployees] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [newOpen, setNewOpen] = useState(false);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [repeatNotice, setRepeatNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [t, e] = await Promise.all([
        apiGet<{ tickets: Ticket[] }>("/api/tickets?limit=200"),
        apiGet<{ employees: Array<{ id: string; name: string; role: string }> }>("/api/employees/assignable").catch(() => ({ employees: [] })),
      ]);
      setTickets(t.tickets);
      setEmployees(e.employees);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load tickets.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (params.get("new") === "1") setNewOpen(true);
  }, [params]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (techFilter && t.assignedTechnicianId !== techFilter) return false;
      if (!needle) return true;
      return (
        t.number.toLowerCase().includes(needle) ||
        t.reportedProblem.toLowerCase().includes(needle) ||
        (t.customer?.name ?? "").toLowerCase().includes(needle) ||
        (t.device?.model ?? "").toLowerCase().includes(needle)
      );
    });
  }, [tickets, q, statusFilter, techFilter]);

  const moveTicket = async (ticket: Ticket, to: string) => {
    if (ticket.status === to) return;
    if (!ALLOWED_TRANSITIONS[ticket.status].includes(to as never)) {
      setError(`"${TICKET_STATUS_LABELS[ticket.status]}" cannot move directly to "${TICKET_STATUS_LABELS[to as keyof typeof TICKET_STATUS_LABELS]}".`);
      return;
    }
    try {
      await apiPost(`/api/tickets/${ticket.id}/status`, { status: to });
      setTickets((prev) => prev.map((t) => (t.id === ticket.id ? { ...t, status: to as Ticket["status"] } : t)));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move ticket.");
      void load();
    }
  };

  const onDrop = (e: DragEvent, status: string) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData("text/plain");
    const ticket = tickets.find((t) => t.id === id);
    if (ticket) void moveTicket(ticket, status);
  };

  return (
    <div>
      <PageHeader
        title="Repairs"
        subtitle={`${tickets.length} ticket${tickets.length === 1 ? "" : "s"} in your workshop`}
        actions={
          <>
            <div className="flex rounded-lg border border-slate-300 bg-white p-0.5" role="group" aria-label="View">
              <button onClick={() => setView("kanban")} className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${view === "kanban" ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                <KanbanSquare className="h-4 w-4" aria-hidden /> Board
              </button>
              <button onClick={() => setView("table")} className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${view === "table" ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                <Table2 className="h-4 w-4" aria-hidden /> Table
              </button>
            </div>
            {can("ticket:create") && (
              <Button onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" aria-hidden /> New repair</Button>
            )}
          </>
        }
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {repeatNotice && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          {repeatNotice}
        </div>
      )}

      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
          <Input className="pl-9" placeholder="Search number, problem, customer, model…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tickets" />
        </div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {TICKET_STATUSES.map((s) => <option key={s} value={s}>{TICKET_STATUS_LABELS[s]}</option>)}
        </Select>
        <Select value={techFilter} onChange={(e) => setTechFilter(e.target.value)} aria-label="Filter by technician">
          <option value="">All technicians</option>
          {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select>
      </div>

      {loading ? (
        <Spinner label="Loading repair tickets…" />
      ) : tickets.length === 0 ? (
        <EmptyState
          title="No repair tickets yet"
          body="Register the first broken device that walks in — it takes under a minute."
          action={can("ticket:create") ? <Button onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" aria-hidden /> New repair</Button> : undefined}
        />
      ) : filtered.length === 0 ? (
        <EmptyState title="No tickets match your filters" body="Try a different search or clear the filters." />
      ) : view === "kanban" ? (
        <div className="scroll-thin -mx-4 flex gap-3 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0">
          {TICKET_STATUSES.map((status) => {
            const column = filtered.filter((t) => t.status === status);
            return (
              <div
                key={status}
                className={`w-64 shrink-0 rounded-2xl border bg-stone-50 p-2.5 ${dragOver === status ? "border-brand-600 bg-brand-50" : "border-slate-200"}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(status); }}
                onDragLeave={() => setDragOver(null)}
                onDrop={(e) => onDrop(e, status)}
              >
                <div className="mb-2 flex items-center justify-between px-1">
                  <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600">{TICKET_STATUS_LABELS[status]}</h2>
                  <Badge className="bg-white text-slate-600 ring-1 ring-slate-200">{column.length}</Badge>
                </div>
                <div className="space-y-2">
                  {column.map((t) => (
                    <div
                      key={t.id}
                      draggable={can("ticket:status")}
                      onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
                      className="cursor-grab rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition-shadow hover:shadow active:cursor-grabbing"
                    >
                      <Link to={`/app/repairs/${t.id}`} className="font-semibold text-slate-900 hover:text-brand-700">{t.number}</Link>
                      <p className="mt-0.5 text-sm font-medium text-slate-700">{t.customer?.name ?? "—"}</p>
                      <p className="text-xs text-slate-500">
                        {[t.device?.manufacturer, t.device?.model].filter(Boolean).join(" ") || t.device?.type || "Device"}
                      </p>
                      <p className="mt-1.5 line-clamp-2 text-xs text-slate-500">{t.reportedProblem}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Badge className={priorityTone(t.priority)}>{titleCase(t.priority)}</Badge>
                        {t.estimatedCostCents != null && <span className="text-xs font-medium text-slate-600">Est. {formatINR(t.estimatedCostCents)}</span>}
                        {t.estimatedCompletionAt && <span className="text-xs text-slate-400">Due {fmtDate(t.estimatedCompletionAt)}</span>}
                      </div>
                      {t.technician && <p className="mt-1.5 text-xs text-slate-400">Tech: {t.technician.name}</p>}
                    </div>
                  ))}
                  {column.length === 0 && <p className="px-1 py-3 text-center text-xs text-slate-400">Drop tickets here</p>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[820px]">
            <thead>
              <tr className="border-b border-slate-100">
                <Th>Ticket</Th><Th>Customer</Th><Th>Device</Th><Th>Status</Th><Th>Priority</Th><Th>Technician</Th><Th>Est. completion</Th><Th>Est. cost</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.id} className="border-b border-slate-50 hover:bg-stone-50">
                  <Td><Link to={`/app/repairs/${t.id}`} className="font-semibold text-brand-700 hover:underline">{t.number}</Link></Td>
                  <Td>{t.customer?.name ?? "—"}</Td>
                  <Td>{[t.device?.manufacturer, t.device?.model].filter(Boolean).join(" ") || t.device?.type || "—"}</Td>
                  <Td><Badge className="bg-teal-50 text-teal-800">{TICKET_STATUS_LABELS[t.status]}</Badge></Td>
                  <Td><Badge className={priorityTone(t.priority)}>{titleCase(t.priority)}</Badge></Td>
                  <Td>{t.technician?.name ?? "Unassigned"}</Td>
                  <Td>{fmtDate(t.estimatedCompletionAt)}</Td>
                  <Td>{t.estimatedCostCents != null ? formatINR(t.estimatedCostCents) : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <NewTicketModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        employees={employees}
        onCreated={(ticket, repeat) => {
          setTickets((prev) => [ticket, ...prev]);
          setNewOpen(false);
          if (repeat) {
            setRepeatNotice(`Note: this device was previously repaired on ticket ${repeat.previousTicketNumber} and is still inside its warranty (until ${fmtDate(repeat.warrantyExpiresAt)}).`);
          }
        }}
      />
      <p className="mt-2 text-xs text-slate-400">Tip: drag a card to another column to change its status. {me ? "" : ""}</p>
    </div>
  );
}

function NewTicketModal({ open, onClose, employees, onCreated }: {
  open: boolean;
  onClose: () => void;
  employees: Array<{ id: string; name: string; role: string }>;
  onCreated: (ticket: Ticket, repeat: { previousTicketNumber: string; warrantyExpiresAt: string } | null) => void;
}) {
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    customerId: "", deviceId: "",
    custName: "", custPhone: "", custEmail: "",
    devType: "phone", devManufacturer: "", devModel: "", devSerial: "",
    reportedProblem: "", priority: "normal", technicianId: "", estDate: "", warrantyMonths: "3",
  });

  useEffect(() => {
    if (!open) return;
    apiGet<{ customers: Customer[] }>("/api/customers?limit=200")
      .then((d) => setCustomers(d.customers))
      .catch(() => undefined);
  }, [open]);

  useEffect(() => {
    if (!form.customerId || mode !== "existing") { setDevices([]); return; }
    apiGet<{ devices: Device[] }>(`/api/devices?customerId=${form.customerId}&limit=100`)
      .then((d) => setDevices(d.devices))
      .catch(() => setDevices([]));
  }, [form.customerId, mode]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const payload: Record<string, unknown> = {
        reportedProblem: form.reportedProblem.trim(),
        priority: form.priority,
        warrantyMonths: Number(form.warrantyMonths),
        ...(form.technicianId ? { assignedTechnicianId: form.technicianId } : {}),
        ...(form.estDate ? { estimatedCompletionAt: new Date(form.estDate).toISOString() } : {}),
      };
      if (mode === "existing") {
        if (!form.customerId || !form.deviceId) throw new Error("Select a customer and one of their devices, or switch to “New customer”.");
        payload.customerId = form.customerId;
        payload.deviceId = form.deviceId;
      } else {
        payload.newCustomer = {
          name: form.custName.trim(),
          phone: form.custPhone.trim() || null,
          email: form.custEmail.trim() || null,
        };
        payload.newDevice = {
          type: form.devType,
          manufacturer: form.devManufacturer.trim() || null,
          model: form.devModel.trim() || null,
          serialNumber: form.devSerial.trim() || null,
        };
      }
      const res = await apiPost<{ ticket: Ticket; warrantyRepeat: { previousTicketNumber: string; warrantyExpiresAt: string } | null }>("/api/tickets", payload);
      // Enrich with customer/device labels for the board without a refetch.
      const ticket: Ticket = {
        ...res.ticket,
        customer: mode === "existing"
          ? { id: form.customerId, name: customers.find((c) => c.id === form.customerId)?.name ?? "Customer" }
          : { id: res.ticket.customerId, name: form.custName.trim(), phone: form.custPhone.trim() || null, email: form.custEmail.trim() || null },
        device: {
          id: res.ticket.deviceId,
          type: mode === "existing" ? (devices.find((d) => d.id === form.deviceId)?.type ?? "device") : form.devType,
          manufacturer: mode === "existing" ? (devices.find((d) => d.id === form.deviceId)?.manufacturer ?? null) : form.devManufacturer.trim() || null,
          model: mode === "existing" ? (devices.find((d) => d.id === form.deviceId)?.model ?? null) : form.devModel.trim() || null,
        },
      };
      onCreated(ticket, res.warrantyRepeat);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the ticket.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New repair ticket" wide>
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <div className="mb-4 flex rounded-lg border border-slate-200 p-0.5" role="group" aria-label="Customer type">
        <button type="button" onClick={() => setMode("existing")} className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${mode === "existing" ? "bg-brand-700 text-white" : "text-slate-600"}`}>Existing customer</button>
        <button type="button" onClick={() => setMode("new")} className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${mode === "new" ? "bg-brand-700 text-white" : "text-slate-600"}`}>New customer</button>
      </div>
      <form onSubmit={submit} className="space-y-4">
        {mode === "existing" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Customer">
              <Select required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value, deviceId: "" })}>
                <option value="">Select customer…</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
              </Select>
            </Field>
            <Field label="Device">
              <Select required value={form.deviceId} onChange={(e) => setForm({ ...form, deviceId: e.target.value })} disabled={!form.customerId}>
                <option value="">{form.customerId ? "Select device…" : "Select customer first"}</option>
                {devices.map((d) => <option key={d.id} value={d.id}>{[d.manufacturer, d.model].filter(Boolean).join(" ") || d.type}{d.serialNumber ? ` · ${d.serialNumber}` : ""}</option>)}
              </Select>
            </Field>
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Customer name"><Input required value={form.custName} onChange={(e) => setForm({ ...form, custName: e.target.value })} /></Field>
              <Field label="Phone"><Input value={form.custPhone} onChange={(e) => setForm({ ...form, custPhone: e.target.value })} /></Field>
              <Field label="Email"><Input type="email" value={form.custEmail} onChange={(e) => setForm({ ...form, custEmail: e.target.value })} /></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <Field label="Device type">
                <Select value={form.devType} onChange={(e) => setForm({ ...form, devType: e.target.value })}>
                  {["phone", "laptop", "tablet", "desktop", "tv", "audio", "appliance", "other"].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
                </Select>
              </Field>
              <Field label="Manufacturer"><Input value={form.devManufacturer} onChange={(e) => setForm({ ...form, devManufacturer: e.target.value })} placeholder="e.g. Samsung" /></Field>
              <Field label="Model"><Input value={form.devModel} onChange={(e) => setForm({ ...form, devModel: e.target.value })} placeholder="e.g. Galaxy M14" /></Field>
              <Field label="Serial number"><Input value={form.devSerial} onChange={(e) => setForm({ ...form, devSerial: e.target.value })} /></Field>
            </div>
          </>
        )}

        <Field label="Reported problem">
          <textarea required rows={3} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100" value={form.reportedProblem} onChange={(e) => setForm({ ...form, reportedProblem: e.target.value })} placeholder="What is wrong with the device?" />
        </Field>

        <div className="grid gap-4 sm:grid-cols-4">
          <Field label="Priority">
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {TICKET_PRIORITIES.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}
            </Select>
          </Field>
          <Field label="Technician">
            <Select value={form.technicianId} onChange={(e) => setForm({ ...form, technicianId: e.target.value })}>
              <option value="">Unassigned</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </Select>
          </Field>
          <Field label="Est. completion"><Input type="date" value={form.estDate} onChange={(e) => setForm({ ...form, estDate: e.target.value })} /></Field>
          <Field label="Warranty (months)">
            <Select value={form.warrantyMonths} onChange={(e) => setForm({ ...form, warrantyMonths: e.target.value })}>
              {[0, 1, 3, 6, 12].map((m) => <option key={m} value={m}>{m} month{m === 1 ? "" : "s"}</option>)}
            </Select>
          </Field>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Create ticket</Button>
        </div>
      </form>
    </Modal>
  );
}
