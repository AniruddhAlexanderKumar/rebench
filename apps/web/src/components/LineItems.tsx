import { Plus, Trash2 } from "lucide-react";
import type { InventoryItem } from "../lib/types";
import { Button, Input, Select } from "./ui";

export interface EditableLine {
  key: string;
  kind: string;
  description: string;
  qty: number;
  unitPriceRupees: string;
  inventoryItemId?: string;
}

export function emptyLine(): EditableLine {
  return { key: Math.random().toString(36).slice(2), kind: "labour", description: "", qty: 1, unitPriceRupees: "", inventoryItemId: "" };
}

export function linesFromApi(lines: Array<{ kind: string; description: string; qty: number; unitPriceCents: number; inventoryItemId?: string | null }> | undefined): EditableLine[] {
  if (!lines?.length) return [emptyLine()];
  return lines.map((l) => ({
    key: Math.random().toString(36).slice(2),
    kind: l.kind,
    description: l.description,
    qty: l.qty,
    unitPriceRupees: (l.unitPriceCents / 100).toFixed(2),
    inventoryItemId: l.inventoryItemId ?? "",
  }));
}

export function LinesEditor({ lines, setLines, items }: {
  lines: EditableLine[];
  setLines: (lines: EditableLine[]) => void;
  items?: InventoryItem[];
}) {
  const update = (key: string, patch: Partial<EditableLine>) =>
    setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const onItemPick = (line: EditableLine, itemId: string) => {
    const item = items?.find((i) => i.id === itemId);
    update(line.key, {
      inventoryItemId: itemId,
      ...(item ? { description: item.name, unitPriceRupees: (item.sellingPriceCents / 100).toFixed(2), kind: "part" } : {}),
    });
  };

  return (
    <div className="space-y-2">
      <div className="hidden grid-cols-12 gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400 sm:grid">
        <span className="col-span-2">Type</span>
        <span className="col-span-4">Description</span>
        <span className="col-span-2">Qty</span>
        <span className="col-span-3">Unit price (₹)</span>
        <span className="col-span-1" />
      </div>
      {lines.map((line) => (
        <div key={line.key} className="grid grid-cols-12 items-center gap-2">
          <div className="col-span-6 sm:col-span-2">
            <Select value={line.kind} onChange={(e) => update(line.key, { kind: e.target.value })} aria-label="Line type">
              <option value="labour">Labour</option>
              <option value="part">Part</option>
              <option value="service">Service</option>
              <option value="fee">Fee</option>
            </Select>
          </div>
          <div className="col-span-6 sm:col-span-4">
            <Input
              value={line.description}
              onChange={(e) => update(line.key, { description: e.target.value })}
              placeholder="Description"
              aria-label="Description"
            />
          </div>
          <div className="col-span-4 sm:col-span-2">
            <Input type="number" min={1} step={1} value={line.qty} onChange={(e) => update(line.key, { qty: Math.max(0, Number(e.target.value) || 0) })} aria-label="Quantity" />
          </div>
          <div className="col-span-6 sm:col-span-3">
            <Input type="number" min={0} step="0.01" value={line.unitPriceRupees} onChange={(e) => update(line.key, { unitPriceRupees: e.target.value })} placeholder="0.00" aria-label="Unit price rupees" />
          </div>
          <div className="col-span-2 flex justify-end sm:col-span-1">
            <button
              type="button"
              aria-label="Remove line"
              className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
              onClick={() => setLines(lines.filter((l) => l.key !== line.key))}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          {items && items.length > 0 && (
            <div className="col-span-12 sm:col-span-5 sm:col-start-3">
              <Select value={line.inventoryItemId ?? ""} onChange={(e) => onItemPick(line, e.target.value)} aria-label="Link inventory item (optional)">
                <option value="">No inventory link</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>{i.name}{i.sku ? ` (${i.sku})` : ""} — stock {i.quantity}</option>
                ))}
              </Select>
            </div>
          )}
        </div>
      ))}
      <Button type="button" variant="outline" onClick={() => setLines([...lines, emptyLine()])}>
        <Plus className="h-4 w-4" aria-hidden /> Add line
      </Button>
    </div>
  );
}

/** Validate + convert editor rows to API lines (unit prices in paise). */
export function editableLinesToApi(lines: EditableLine[]): Array<{ kind: string; description: string; qty: number; unitPriceCents: number; inventoryItemId?: string }> {
  const out: Array<{ kind: string; description: string; qty: number; unitPriceCents: number; inventoryItemId?: string }> = [];
  for (const l of lines) {
    const desc = l.description.trim();
    if (!desc) continue;
    const price = Math.round((Number(l.unitPriceRupees) || 0) * 100);
    out.push({
      kind: l.kind,
      description: desc,
      qty: Math.max(1, Math.round(l.qty) || 1),
      unitPriceCents: price,
      ...(l.inventoryItemId ? { inventoryItemId: l.inventoryItemId } : {}),
    });
  }
  return out;
}
