import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost } from "../../lib/api";
import type { Supplier } from "../../lib/types";
import { useAuth } from "../../context/AuthContext";
import { Button, Card, EmptyState, ErrorBanner, Field, Input, Modal, PageHeader, Spinner, Td, Textarea, Th } from "../../components/ui";

export function SuppliersPage() {
  const { can } = useAuth();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ suppliers: Supplier[] }>("/api/inventory/suppliers");
      setSuppliers(d.suppliers);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load suppliers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const remove = async (s: Supplier) => {
    if (!window.confirm(`Delete supplier "${s.name}"?`)) return;
    try {
      await apiDelete(`/api/inventory/suppliers/${s.id}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete supplier.");
    }
  };

  return (
    <div>
      <PageHeader
        title="Suppliers"
        subtitle="Where your components come from."
        actions={can("supplier:manage") ? <Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="h-4 w-4" aria-hidden /> Add supplier</Button> : undefined}
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {loading ? <Spinner label="Loading suppliers…" /> : suppliers.length === 0 ? (
        <EmptyState title="No suppliers yet" body="Add your component suppliers so inventory items can reference them." action={can("supplier:manage") ? <Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="h-4 w-4" aria-hidden /> Add supplier</Button> : undefined} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[680px]">
            <thead><tr className="border-b border-slate-100"><Th>Supplier</Th><Th>Contact</Th><Th>Phone</Th><Th>Email</Th><Th /></tr></thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.id} className="border-b border-slate-50 hover:bg-stone-50">
                  <Td className="font-medium text-slate-900">{s.name}</Td>
                  <Td>{s.contactName ?? "—"}</Td>
                  <Td>{s.phone ?? "—"}</Td>
                  <Td>{s.email ?? "—"}</Td>
                  <Td className="text-right">
                    {can("supplier:manage") && (
                      <span className="inline-flex gap-1">
                        <Button variant="ghost" onClick={() => { setEditing(s); setOpen(true); }}>Edit</Button>
                        <Button variant="ghost" onClick={() => void remove(s)}>Delete</Button>
                      </span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? "Edit supplier" : "Add supplier"}>
        <SupplierForm
          supplier={editing}
          onClose={() => setOpen(false)}
          onSaved={async () => { setOpen(false); await load(); }}
        />
      </Modal>
    </div>
  );
}

function SupplierForm({ supplier, onClose, onSaved }: { supplier: Supplier | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState({
    name: supplier?.name ?? "", contactName: supplier?.contactName ?? "", phone: supplier?.phone ?? "",
    email: supplier?.email ?? "", address: supplier?.address ?? "", notes: supplier?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setForm({
      name: supplier?.name ?? "", contactName: supplier?.contactName ?? "", phone: supplier?.phone ?? "",
      email: supplier?.email ?? "", address: supplier?.address ?? "", notes: supplier?.notes ?? "",
    });
  }, [supplier]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const payload = {
      name: form.name.trim(), contactName: form.contactName.trim() || null,
      phone: form.phone.trim() || null, email: form.email.trim() || null,
      address: form.address.trim() || null, notes: form.notes.trim() || null,
    };
    try {
      if (supplier) await apiPatch(`/api/inventory/suppliers/${supplier.id}`, payload);
      else await apiPost("/api/inventory/suppliers", payload);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save supplier.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form onSubmit={submit} className="space-y-4">
        <Field label="Supplier name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Contact person"><Input value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} /></Field>
          <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        </div>
        <Field label="Email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Address"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
        <Field label="Notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{supplier ? "Save changes" : "Add supplier"}</Button>
        </div>
      </form>
    </>
  );
}
