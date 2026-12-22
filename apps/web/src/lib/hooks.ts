import { useCallback, useEffect, useState } from "react";
import { apiGet } from "./api";

export interface DashboardData {
  range: { from: string; to: string };
  plan: string;
  activeTickets: number;
  completedInRange: number;
  pendingQuotations: number;
  outstandingCents: number;
  revenueCents: number;
  avgTurnaroundHours: number | null;
  lowStockItems: Array<{ id: string; name: string; sku?: string | null; quantity: number; minStock: number; suggestedReorderQty: number }>;
  technicianWorkload: Array<{ technicianId: string | null; technicianName: string; role: string; openTickets: number }>;
  ticketsByStatus: Array<{ status: string; count: number }>;
  revenueByDay: Array<{ day: string; revenueCents: number }>;
  profitabilityAvailable: boolean;
  profitability: { tickets: Array<{ ticketId: string; ticketNumber: string; invoiceCents: number; partsCostCents: number; internalLabourCostCents: number; grossProfitCents: number; completedAt?: string | null }>; totalGrossProfitCents: number } | null;
}

export function rangeFor(days: number): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  return { from: from.toISOString(), to: to.toISOString() };
}

export function useDashboard(days: number) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const { from, to } = rangeFor(days);
    try {
      const d = await apiGet<DashboardData>(`/api/dashboard?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load dashboard.");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => { void load(); }, [load]);
  return { data, error, loading, reload: load };
}

export function useApiList<T>(fetcher: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fetcher());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}
