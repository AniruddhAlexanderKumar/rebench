import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Barcode, History, Plus, Search } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost } from "../../lib/api";
import type { InventoryItem, Supplier } from "../../lib/types";
import { fmtDateTime, formatINR, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, Input, Modal, PageHeader, Select, Spinner, Td, Textarea, Th } from "../../components/ui";
import { cn } from "../../components/cn";

interface Movement {
  id: string; type: string; quantityDelta: number; balanceAfter: number;
  reason?: string | null; createdAt: string;
}

function BarcodeVisual({ value }: { value: string }) {
  const bars = Array.from(value).flatMap((ch) => {
    const code = ch.charCodeAt(0) % 5;
    return Array.from({ length: code + 1 }, (_, i) => (i % 2 === 0 ? 2 : 1));
  });
  return (
    <span className="inline-flex flex-col items-start gap-0.5" aria-label={`Barcode ${value}`}>
      <span className="flex h-6 items-stretch gap-[1px]" aria-hidden>
        {bars.slice(0, 40).map((w, i) => (
          <span key={i} className="bg-slate-800" style={{ width: `${w}px` }} />
        ))}
      </span>
      <span className="text-[10px] tracking-widest text-slate-500">{value}</span>
    </span>
  );
}

export function InventoryPage() {
  const { can } = useAuth();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [adjusting, setAdjusting] = useState<InventoryItem | null>(null);
  const [historyItem, setHistoryItem] = useState<InventoryItem | null>(null);
  const [movements, setMovements] = useState<Movement[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [i, s] = await Promise.all([
        apiGet<{ items: InventoryItem[] }>(`/api/inventory/items?limit=200${lowOnly ? "&lowStock=1" : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
        apiGet<{ suppliers: Supplier[] }>("/api/inventory/suppliers").catch(() => ({ suppliers: [] })),
      ]);
      setItems(i.items);
      setSuppliers(s.suppliers);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load inventory.");
    } finally {
      setLoading(false);
    }
  }, [q, lowOnly]);

  useEffect(() => { void load(); }, [load]);

  const openHistory = async (item: InventoryItem) => {
    setHistoryItem(item);
    setMovements([]);
    try {
      const d = await apiGet<{ movements: Movement[] }>(`/api/inventory/items/${item.id}`);
      setMovements(d.movements);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load movements.");
    }
  };

  const lowCount = items.filter((i) => i.lowStock).length;

  return (
    <div>
      <PageHeader
        title="Inventory"
        subtitle={`${items.length} item${items.length === 1 ? "" : "s"}${lowCount ? ` · ${lowCount} at or below minimum stock` : ""}`}
        actions={can("inventory:create") ? (
          <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="h-4 w-4" aria-hidden /> Add item</Button>
        ) : undefined}
      />
      <ErrorBanner message={error} onClose={() => setError(null)} />

      <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void load(); }}>
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
          <Input className="pl-9" placeholder="Search name, SKU, barcode or category — or scan a barcode here…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search inventory" />
        </div>
        <button
          type="button"
          onClick={() => setLowOnly(!lowOnly)}
          className={cn("rounded-lg border px-3.5 py-2 text-sm font-medium", lowOnly ? "border-amber-400 bg-amber-50 text-amber-800" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50")}
          aria-pressed={lowOnly}
        >
          Low stock only
        </button>
      </form>
      <p className="mb-3 flex items-center gap-1.5 text-xs text-slate-400">
        <Barcode className="h-4 w-4" aria-hidden />
        Barcode scanners work as keyboards — scan into the search box and the item appears. Camera scanning is available on supported devices via the browser; most workshops use a USB/Bluetooth scanner.
      </p>

      {loading ? <Spinner label="Loading inventory…" /> : items.length === 0 ? (
        <EmptyState title="No inventory items" body="Add components you stock — screens, batteries, chargers, boards — with opening quantities." action={can("inventory:create") ? <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="h-4 w-4" aria-hidden /> Add item</Button> : undefined} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[900px]">
            <thead><tr className="border-b border-slate-100"><Th>Item</Th><Th>SKU / Barcode</Th><Th>Category</Th><Th>Stock</Th><Th>Cost</Th><Th>Selling</Th><Th>Location</Th><Th>Status</Th><Th /></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="border-b border-slate-50 hover:bg-stone-50">
                  <Td>
                    <span className="font-medium text-slate-900">{i.name}</span>
                    {i.supplierId && suppliers.find((s) => s.id === i.supplierId) && (
                      <span className="block text-xs text-slate-400">{suppliers.find((s) => s.id === i.supplierId)?.name}</span>
                    )}
                  </Td>
                  <Td>
                    {i.sku && <span className="block text-xs font-medium text-slate-600">{i.sku}</span>}
                    {i.barcode && <BarcodeVisual value={i.barcode} />}
                    {!i.sku && !i.barcode && <span className="text-slate-400">—</span>}
                  </Td>
                  <Td>{i.category ?? "—"}</Td>
                  <Td className={cn("font-semibold", i.lowStock ? "text-red-700" : "text-slate-800")}>{i.quantity}</Td>
                  <Td>{formatINR(i.costPriceCents)}</Td>
                  <Td>{formatINR(i.sellingPriceCents)}</Td>
                  <Td>{i.location ?? "—"}</Td>
                  <Td>
                    {i.lowStock ? (
                      <Badge className="bg-red-100 text-red-800">Low stock{i.suggestedReorderQty ? ` · reorder ${i.suggestedReorderQty}` : ""}</Badge>
                    ) : (
                      <Badge className="bg-emerald-50 text-emerald-800">In stock</Badge>
                    )}
                  </Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" onClick={() => void openHistory(i)} aria-label={`Movement history for ${i.name}`}><History className="h-4 w-4" aria-hidden /></Button>
                      {can("inventory:adjust") && <Button variant="outline" onClick={() => setAdjusting(i)}>Adjust</Button>}
                      {can("inventory:update") && <Button variant="ghost" onClick={() => { setEditing(i); setFormOpen(true); }}>Edit</Button>}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <ItemFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        item={editing}
        suppliers={suppliers}
        onSaved={async () => { setFormOpen(false); await load(); }}
        setError={setError}
      />
      <AdjustModal item={adjusting} onClose={() => setAdjusting(null)} onDone={async () => { setAdjusting(null); await load(); }} />

      <Modal open={!!historyItem} onClose={() => setHistoryItem(null)} title={`Stock movements — ${historyItem?.name ?? ""}`} wide>
        {movements.length === 0 ? (
          <p className="text-sm text-slate-500">No movements recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px]">
              <thead><tr className="border-b border-slate-100"><Th>When</Th><Th>Type</Th><Th>Change</Th><Th>Balance</Th><Th>Reason</Th></tr></thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id} className="border-b border-slate-50">
                    <Td className="whitespace-nowrap">{fmtDateTime(m.createdAt)}</Td>
                    <Td>{titleCase(m.type)}</Td>
                    <Td className={m.quantityDelta >= 0 ? "font-semibold text-emerald-700" : "font-semibold text-red-700"}>{m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}</Td>
                    <Td>{m.balanceAfter}</Td>
                    <Td>{m.reason ?? "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {can("inventory:update") && (
        <p className="mt-3 text-xs text-slate-400">
          Tip: deleting an item is available from Edit → Delete. Stock is changed via Adjust or by applying parts to tickets, keeping a full audit trail.
        </p>
      )}
    </div>
  );
}

function ItemFormModal({ open, onClose, item, suppliers, onSaved, setError }: {
  open: boolean; onClose: () => void; item: InventoryItem | null;
  suppliers: Supplier[]; onSaved: () => Promise<void>; setError: (m: string | null) => void;
}) {
  const [form, setForm] = useState({ name: "", sku: "", category: "", barcode: "", quantity: "0", minStock: "0", cost: "", selling: "", supplierId: "", location: "", notes: "" });
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    setForm(item ? {
      name: item.name, sku: item.sku ?? "", category: item.category ?? "", barcode: item.barcode ?? "",
      quantity: String(item.quantity), minStock: String(item.minStock),
      cost: (item.costPriceCents / 100).toString(), selling: (item.sellingPriceCents / 100).toString(),
      supplierId: item.supplierId ?? "", location: item.location ?? "", notes: item.notes ?? "",
    } : { name: "", sku: "", category: "", barcode: "", quantity: "0", minStock: "0", cost: "", selling: "", supplierId: "", location: "", notes: "" });
  }, [open, item]);

  const toCents = (v: string) => Math.round((Number(v) || 0) * 100);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setLocalError(null);
    try {
      if (item) {
        await apiPatch(`/api/inventory/items/${item.id}`, {
          name: form.name.trim(), sku: form.sku.trim() || null, category: form.category.trim() || null,
          barcode: form.barcode.trim() || null, minStock: Number(form.minStock) || 0,
          costPriceCents: toCents(form.cost), sellingPriceCents: toCents(form.selling),
          supplierId: form.supplierId || null, location: form.location.trim() || null, notes: form.notes.trim() || null,
        });
      } else {
        await apiPost("/api/inventory/items", {
          name: form.name.trim(), sku: form.sku.trim() || null, category: form.category.trim() || null,
          barcode: form.barcode.trim() || null, quantity: Number(form.quantity) || 0, minStock: Number(form.minStock) || 0,
          costPriceCents: toCents(form.cost), sellingPriceCents: toCents(form.selling),
          supplierId: form.supplierId || null, location: form.location.trim() || null, notes: form.notes.trim() || null,
        });
      }
      await onSaved();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Could not save item.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!item || !window.confirm(`Remove "${item.name}" from inventory?`)) return;
    setBusy(true);
    try {
      await apiDelete(`/api/inventory/items/${item.id}`);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete item.");
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={item ? "Edit item" : "Add inventory item"} wide>
      <ErrorBanner message={localError} onClose={() => setLocalError(null)} />
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Item name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Battery iPhone 11" /></Field>
          <Field label="Category"><Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Batteries, Displays…" /></Field>
          <Field label="SKU"><Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} /></Field>
          <Field label="Barcode / QR ID"><Input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="Scan or type" /></Field>
          {!item && <Field label="Opening quantity"><Input type="number" min={0} step={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></Field>}
          <Field label="Minimum stock (alert below this)"><Input type="number" min={0} step={1} value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} /></Field>
          <Field label="Cost price (₹)"><Input type="number" min={0} step="0.01" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} /></Field>
          <Field label="Selling price (₹)"><Input type="number" min={0} step="0.01" value={form.selling} onChange={(e) => setForm({ ...form, selling: e.target.value })} /></Field>
          <Field label="Supplier">
            <Select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
              <option value="">None</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Storage location"><Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Shelf A1" /></Field>
        </div>
        <Field label="Notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <div className="flex items-center justify-between">
          {item ? (
            <Button type="button" variant="danger" onClick={() => void remove()} loading={busy}>Delete item</Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy}>{item ? "Save changes" : "Add item"}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function AdjustModal({ item, onClose, onDone }: {
  item: InventoryItem | null; onClose: () => void; onDone: () => Promise<void>;
}) {
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setDelta(""); setReason(""); setLocalError(null); }, [item]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!item) return;
    setBusy(true); setLocalError(null);
    try {
      await apiPost(`/api/inventory/items/${item.id}/adjustments`, { delta: Number(delta), reason: reason.trim() });
      await onDone();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Adjustment failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={!!item} onClose={onClose} title={`Adjust stock — ${item?.name ?? ""}`}>
      <ErrorBanner message={localError} onClose={() => setLocalError(null)} />
      <p className="mb-3 text-sm text-slate-600">Current stock: <strong>{item?.quantity}</strong>. Enter a positive delta to add stock (purchase) or a negative delta to remove it. Stock can never go below zero.</p>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Change (+ / −)"><Input required type="number" step={1} value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="e.g. 10 or -2" /></Field>
        <Field label="Reason"><Input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Purchase invoice…, damaged…" /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Apply adjustment</Button>
        </div>
      </form>
    </Modal>
  );
}
