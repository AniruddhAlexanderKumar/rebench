import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import { apiGet, apiPost } from "../../lib/api";
import type { Customer, Device } from "../../lib/types";
import { fmtDate, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Button, Card, EmptyState, ErrorBanner, Field, Input, Modal, PageHeader, Select, Spinner, Td, Textarea, Th } from "../../components/ui";

export function DevicesPage() {
  const { can } = useAuth();
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);

  const load = useCallback(async (search = "") => {
    setLoading(true);
    try {
      const d = await apiGet<{ devices: Device[] }>(`/api/devices?limit=200${search ? `&q=${encodeURIComponent(search)}` : ""}`);
      setDevices(d.devices);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load devices.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div>
      <PageHeader
        title="Devices"
        subtitle="Every device you've taken in, linked to its customer and repair history."
        actions={can("device:create") ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden /> Add device</Button> : undefined}
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form className="mb-4 max-w-md" onSubmit={(e) => { e.preventDefault(); void load(q); }}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
          <Input className="pl-9" placeholder="Search model, manufacturer or serial…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search devices" />
        </div>
      </form>

      {loading ? <Spinner label="Loading devices…" /> : devices.length === 0 ? (
        <EmptyState title="No devices registered" body="Devices are usually created with a repair ticket, but you can register them here too." action={can("device:create") ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden /> Add device</Button> : undefined} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[700px]">
            <thead><tr className="border-b border-slate-100"><Th>Device</Th><Th>Type</Th><Th>Serial</Th><Th>Customer</Th><Th>Registered</Th></tr></thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id} className="border-b border-slate-50 hover:bg-stone-50">
                  <Td className="font-medium text-slate-900">{[d.manufacturer, d.model].filter(Boolean).join(" ") || "—"}</Td>
                  <Td>{titleCase(d.type)}</Td>
                  <Td>{d.serialNumber ?? "—"}</Td>
                  <Td>{d.customer ? <Link to={`/app/customers/${d.customer.id}`} className="font-medium text-brand-700 hover:underline">{d.customer.name}</Link> : "—"}</Td>
                  <Td>{fmtDate(d.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <DeviceFormModal open={open} onClose={() => setOpen(false)} onCreated={(d) => { setDevices((p) => [d, ...p]); setOpen(false); }} />
    </div>
  );
}

function DeviceFormModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (d: Device) => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [form, setForm] = useState({ customerId: "", type: "phone", manufacturer: "", model: "", serialNumber: "", conditionNotes: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    apiGet<{ customers: Customer[] }>("/api/customers?limit=200").then((d) => setCustomers(d.customers)).catch(() => undefined);
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await apiPost<{ device: Device }>("/api/devices", {
        customerId: form.customerId,
        type: form.type,
        manufacturer: form.manufacturer.trim() || null,
        model: form.model.trim() || null,
        serialNumber: form.serialNumber.trim() || null,
        conditionNotes: form.conditionNotes.trim() || null,
      });
      onCreated({ ...res.device, customer: customers.find((c) => c.id === form.customerId) ? { id: form.customerId, name: customers.find((c) => c.id === form.customerId)!.name } : undefined });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add device.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Add device">
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form onSubmit={submit} className="space-y-4">
        <Field label="Customer">
          <Select required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
            <option value="">Select customer…</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Type">
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {["phone", "laptop", "tablet", "desktop", "tv", "audio", "appliance", "other"].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
            </Select>
          </Field>
          <Field label="Manufacturer"><Input value={form.manufacturer} onChange={(e) => setForm({ ...form, manufacturer: e.target.value })} /></Field>
          <Field label="Model"><Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} /></Field>
        </div>
        <Field label="Serial number"><Input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} /></Field>
        <Field label="Condition notes"><Textarea rows={2} value={form.conditionNotes} onChange={(e) => setForm({ ...form, conditionNotes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Add device</Button>
        </div>
      </form>
    </Modal>
  );
}
