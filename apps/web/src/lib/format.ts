import {
  centsToRupeesInput,
  formatINR,
  rupeesToCents,
  TICKET_STATUS_LABELS,
  type TicketStatus,
} from "@rebench/shared";

export { formatINR, rupeesToCents, centsToRupeesInput, TICKET_STATUS_LABELS };
export type { TicketStatus };

export function fmtDate(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function fmtDateTime(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function statusTone(status: string): string {
  const map: Record<string, string> = {
    received: "bg-sky-100 text-sky-800",
    awaiting_diagnosis: "bg-indigo-100 text-indigo-800",
    diagnosing: "bg-violet-100 text-violet-800",
    awaiting_customer_approval: "bg-amber-100 text-amber-800",
    awaiting_parts: "bg-orange-100 text-orange-800",
    repair_in_progress: "bg-teal-100 text-teal-800",
    quality_check: "bg-cyan-100 text-cyan-800",
    ready_for_collection: "bg-emerald-100 text-emerald-800",
    completed: "bg-slate-200 text-slate-700",
    cancelled: "bg-red-100 text-red-800",
    draft: "bg-slate-100 text-slate-700",
    sent: "bg-amber-100 text-amber-800",
    approved: "bg-emerald-100 text-emerald-800",
    rejected: "bg-red-100 text-red-800",
    expired: "bg-orange-100 text-orange-800",
    converted: "bg-teal-100 text-teal-800",
    superseded: "bg-stone-200 text-stone-600",
    issued: "bg-sky-100 text-sky-800",
    partially_paid: "bg-amber-100 text-amber-800",
    paid: "bg-emerald-100 text-emerald-800",
    overdue: "bg-red-100 text-red-800",
    void: "bg-stone-200 text-stone-600",
    refunded: "bg-purple-100 text-purple-800",
    applied: "bg-teal-100 text-teal-800",
    returned: "bg-stone-200 text-stone-700",
  };
  return map[status] ?? "bg-slate-100 text-slate-700";
}

export function priorityTone(priority: string): string {
  const map: Record<string, string> = {
    low: "bg-slate-100 text-slate-600",
    normal: "bg-sky-100 text-sky-800",
    high: "bg-amber-100 text-amber-800",
    urgent: "bg-red-100 text-red-800",
  };
  return map[priority] ?? "bg-slate-100 text-slate-700";
}

export function titleCase(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
