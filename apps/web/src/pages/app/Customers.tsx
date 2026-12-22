import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import { apiGet, apiPost } from "../../lib/api";
import type { Customer } from "../../lib/types";
import { fmtDate } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Button, Card, EmptyState, ErrorBanner, Field, Input, Modal, PageHeader, Spinner, Td, Textarea, Th } from "../../components/ui";

export function CustomersPage() {
  const { can } = useAuth();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);

  const load = useCallback(async (search = "") => {
    setLoading(true);
    try {
      const d = await apiGet<{ customers: Customer[] }>(`/api/customers?limit=200${search ? `&q=${encodeURIComponent(search)}` : ""}`);
      setCustomers(d.customers);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load customers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle="Everyone who has trusted your bench."
        actions={can("customer:create") ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden /> Add customer</Button> : undefined}
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form
        className="mb-4 max-w-md"
        onSubmit={(e) => { e.preventDefault(); void load(q); }}
      >
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
          <Input className="pl-9" placeholder="Search name, phone or email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        </div>
      </form>

      {loading ? <Spinner label="Loading customers…" /> : customers.length === 0 ? (
        <EmptyState title="No customers yet" body="Add your first customer — or create one inline while booking a repair." action={can("customer:create") ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden /> Add customer</Button> : undefined} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[680px]">
            <thead><tr className="border-b border-slate-100"><Th>Name</Th><Th>Phone</Th><Th>Email</Th><Th>Customer since</Th><Th /></tr></thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.id} className="border-b border-slate-50 hover:bg-stone-50">
                  <Td><Link to={`/app/customers/${c.id}`} className="font-semibold text-brand-700 hover:underline">{c.name}</Link></Td>
                  <Td>{c.phone ?? "—"}</Td>
                  <Td>{c.email ?? "—"}</Td>
                  <Td>{fmtDate(c.createdAt)}</Td>
                  <Td className="text-right"><Link to={`/app/customers/${c.id}`} className="text-sm font-medium text-brand-700 hover:underline">View profile</Link></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <CustomerFormModal open={open} onClose={() => setOpen(false)} onCreated={(c) => { setCustomers((p) => [c, ...p]); setOpen(false); }} />
    </div>
  );
}

export function CustomerFormModal({ open, onClose, onCreated }: {
  open: boolean; onClose: () => void;
  onCreated: (c: Customer) => void;
}) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "", notes: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await apiPost<{ customer: Customer }>("/api/customers", {
        name: form.name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        notes: form.notes.trim() || null,
      });
      onCreated(res.customer);
      setForm({ name: "", phone: "", email: "", address: "", notes: "" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create customer.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Add customer">
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 …" /></Field>
          <Field label="Email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        </div>
        <Field label="Address"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
        <Field label="Notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Add customer</Button>
        </div>
      </form>
    </Modal>
  );
}
