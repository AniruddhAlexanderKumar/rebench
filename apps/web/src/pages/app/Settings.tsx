import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Building2, Download, Trash2 } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost, downloadFile } from "../../lib/api";
import type { Branch } from "../../lib/types";
import { fmtDateTime, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Badge, Button, Card, ErrorBanner, Field, Input, PageHeader, Spinner, Td, Th } from "../../components/ui";

interface SettingsResponse {
  organisation: {
    id: string; name: string; email: string; phone?: string | null; address?: string | null;
    gstin?: string | null; currency: string; taxRateBps: number; plan: string;
    deletionRequestedAt?: string | null;
    analyticsOptIn?: boolean; analyticsOptedInAt?: string | null; analyticsOptedOutAt?: string | null;
  };
  branches: Branch[];
  plan: { name: string; multipleBranches: boolean };
}

interface AuditLog {
  id: string; action: string; entityType: string; entityId?: string | null; createdAt: string;
  userId?: string | null;
}

export function SettingsPage() {
  const { can, refresh } = useAuth();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", email: "", phone: "", address: "", gstin: "", taxRateBps: "1800" });
  const [busy, setBusy] = useState(false);
  const [branchForm, setBranchForm] = useState({ name: "", address: "" });
  const [analyticsOptIn, setAnalyticsOptIn] = useState(false);
  const [audit, setAudit] = useState<AuditLog[]>([]);
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<SettingsResponse>("/api/organisation/settings");
      setData(d);
      setForm({
        name: d.organisation.name, email: d.organisation.email, phone: d.organisation.phone ?? "",
        address: d.organisation.address ?? "", gstin: d.organisation.gstin ?? "",
        taxRateBps: String(d.organisation.taxRateBps),
      });
      setAnalyticsOptIn(d.organisation.analyticsOptIn ?? false);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!can("audit:read")) return;
    apiGet<{ auditLogs: AuditLog[] }>("/api/organisation/audit-logs?limit=30")
      .then((d) => setAudit(d.auditLogs))
      .catch(() => undefined);
  }, [can]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try {
      await apiPatch("/api/organisation/settings", {
        name: form.name.trim(), email: form.email.trim(),
        phone: form.phone.trim() || null, address: form.address.trim() || null,
        gstin: form.gstin.trim() || null, taxRateBps: Number(form.taxRateBps) || 0,
      });
      setNotice("Organisation settings saved.");
      await load();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setBusy(false);
    }
  };

  const saveAnalyticsPreference = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      await apiPatch("/api/organisation/settings", { analyticsOptIn });
      setNotice(analyticsOptIn
        ? "Thank you — this organisation now contributes fully anonymised statistics to industry benchmarking."
        : "Analytics preference saved. This organisation is excluded from future benchmarking aggregates.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save analytics preference.");
    } finally {
      setBusy(false);
    }
  };

  const withdrawAnalytics = async () => {
    if (!window.confirm("Withdraw analytics consent and delete this organisation's contributions from future benchmarking? This takes effect immediately.")) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await apiPost<{ message: string }>("/api/organisation/analytics/withdraw", {});
      setAnalyticsOptIn(false);
      setNotice(res.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not withdraw analytics consent.");
    } finally {
      setBusy(false);
    }
  };

  const addBranch = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await apiPost("/api/organisation/branches", { name: branchForm.name.trim(), address: branchForm.address.trim() || null });
      setBranchForm({ name: "", address: "" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add branch.");
    } finally {
      setBusy(false);
    }
  };

  const deleteBranch = async (b: Branch) => {
    if (!window.confirm(`Delete branch "${b.name}"?`)) return;
    try {
      await apiDelete(`/api/organisation/branches/${b.id}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete branch.");
    }
  };

  const requestDeletion = async () => {
    if (!window.confirm("Request deletion of this entire Rebench workspace and all its data? This records a formal deletion request.")) return;
    try {
      const res = await apiPost<{ message: string }>("/api/organisation/delete-request", { confirm: true });
      setNotice(res.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record the request.");
    }
  };

  if (loading && !data) return <Spinner label="Loading settings…" />;

  return (
    <div>
      <PageHeader title="Organisation settings" subtitle="Your business profile, tax defaults, branches and data controls." />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-semibold text-slate-900"><Building2 className="h-5 w-5 text-brand-700" aria-hidden /> Business profile</h2>
          {data && (
            <form onSubmit={save} className="mt-4 space-y-4">
              <Field label="Business name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} disabled={!can("org:settings")} /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Business email"><Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} disabled={!can("org:settings")} /></Field>
                <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} disabled={!can("org:settings")} /></Field>
              </div>
              <Field label="Address"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} disabled={!can("org:settings")} /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="GSTIN (optional, shown on PDFs)">
                  <Input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} placeholder="22AAAAA0000A1Z5" disabled={!can("org:settings")} />
                </Field>
                <Field label="Default tax rate (%)" hint="Pre-filled on quotations and invoices. Rebench applies your configured rate; it does not file tax returns.">
                  <Input type="number" min={0} step="0.01" value={(Number(form.taxRateBps) / 100).toString()} onChange={(e) => setForm({ ...form, taxRateBps: String(Math.round((Number(e.target.value) || 0) * 100)) })} disabled={!can("org:settings")} />
                </Field>
              </div>
              {can("org:settings") && <Button type="submit" loading={busy}>Save settings</Button>}
            </form>
          )}
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">Branches</h2>
              <Badge className={data?.plan.multipleBranches ? "bg-teal-50 text-teal-800" : "bg-stone-100 text-stone-600"}>
                {data?.plan.name} plan
              </Badge>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {data?.plan.multipleBranches
                ? "Your plan includes multiple branches."
                : "Multiple branches are a Business-plan feature. One (default) branch is included on every plan."}
            </p>
            <ul className="mt-3 divide-y divide-slate-100">
              {(data?.branches ?? []).map((b) => (
                <li key={b.id} className="flex items-center justify-between py-2.5 text-sm">
                  <span>
                    <span className="font-medium text-slate-800">{b.name}</span>
                    {b.isDefault && <Badge className="ml-2 bg-brand-50 text-brand-700">Default</Badge>}
                    {b.address && <span className="block text-xs text-slate-400">{b.address}</span>}
                  </span>
                  {can("branch:manage") && !b.isDefault && (
                    <Button variant="ghost" onClick={() => void deleteBranch(b)}>Delete</Button>
                  )}
                </li>
              ))}
            </ul>
            {can("branch:manage") && (
              <form onSubmit={addBranch} className="mt-3 grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <Field label="Branch name"><Input required value={branchForm.name} onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })} placeholder="e.g. Andheri West" /></Field>
                <Field label="Address"><Input value={branchForm.address} onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })} /></Field>
                <Button type="submit" loading={busy}>Add branch</Button>
              </form>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Analytics & benchmarking preferences</h2>
            <p className="mt-1 text-sm text-slate-500">
              With your permission, Rebench includes this organisation in fully anonymised industry statistics
              (repair categories, turnaround, completion rates) used for product improvement and future commercial
              benchmarking. No customer contacts, invoice details, device serials or organisation identity are ever
              included, and categories from fewer than 5 organisations are suppressed.
            </p>
            <p className="mt-2 text-sm">
              <span className="text-slate-500">Current status: </span>
              {data?.organisation.analyticsOptIn
                ? <span className="font-semibold text-emerald-700">Opted in{data.organisation.analyticsOptedInAt ? ` since ${fmtDateTime(data.organisation.analyticsOptedInAt)}` : ""}</span>
                : <span className="font-semibold text-slate-700">Opted out</span>}
            </p>
            <label className="mt-3 flex items-start gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-brand-700"
                checked={analyticsOptIn}
                onChange={(e) => setAnalyticsOptIn(e.target.checked)}
                disabled={!can("org:settings")}
              />
              <span>Include this organisation in anonymised benchmarking aggregates.</span>
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              {can("org:settings") && (
                <Button variant="outline" loading={busy} onClick={() => void saveAnalyticsPreference()}>Save preference</Button>
              )}
              {can("org:settings") && data?.organisation.analyticsOptIn && (
                <Button variant="danger" loading={busy} onClick={() => void withdrawAnalytics()}>Withdraw consent & delete contributions</Button>
              )}
            </div>
            <p className="mt-2 text-xs text-slate-400">
              Retention: aggregates are recomputed from source records, so withdrawing deletes your future
              contributions immediately. Operational records (tickets, invoices) are retained while your workspace
              is active and erased under the workspace deletion process.
            </p>
          </Card>

          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Your data</h2>
            <p className="mt-1 text-sm text-slate-500">Export everything in this workspace (customers, tickets, inventory, quotes, invoices, payments) as JSON — anytime, owner only.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {can("org:export") ? (
                <Button variant="outline" onClick={() => void downloadFile("/api/organisation/export", "rebench-export.json")}>
                  <Download className="h-4 w-4" aria-hidden /> Export workspace data
                </Button>
              ) : (
                <p className="text-sm text-slate-500">Only the business owner can export data.</p>
              )}
            </div>
            {can("org:delete") && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <p className="text-sm text-slate-500">
                  {data?.organisation.deletionRequestedAt
                    ? `Deletion requested on ${fmtDateTime(data.organisation.deletionRequestedAt)}.`
                    : "Request permanent deletion of this workspace. The request is recorded and processed under the retention policy."}
                </p>
                <Button variant="danger" className="mt-2" onClick={() => void requestDeletion()}>
                  <Trash2 className="h-4 w-4" aria-hidden /> Request workspace deletion
                </Button>
              </div>
            )}
          </Card>
        </div>
      </div>

      <Card className="mt-5 p-5">
        <h2 className="font-semibold text-slate-900">Offline recovery codes</h2>
        <p className="mt-1 text-sm text-slate-600">Regenerate after signing in with your current password. New codes replace all previous codes and are shown once; store them offline.</p>
        {recoveryCodes ? <pre className="my-3 whitespace-pre-wrap rounded-lg bg-slate-100 p-4 font-mono text-sm">{recoveryCodes.join("\n")}</pre> : <div className="mt-3 flex flex-wrap items-end gap-3"><Field label="Current password"><Input type="password" autoComplete="current-password" value={recoveryPassword} onChange={(e) => setRecoveryPassword(e.target.value)} /></Field><Button onClick={async () => { try { const result = await apiPost<{recoveryCodes:string[]}>("/api/auth/recovery-codes/regenerate", { password: recoveryPassword }); setRecoveryCodes(result.recoveryCodes); setRecoveryPassword(""); } catch (err) { setError(err instanceof Error ? err.message : "Could not regenerate codes."); } }}>Regenerate codes</Button></div>}
      </Card>

      {can("audit:read") && audit.length > 0 && (
        <Card className="mt-5 overflow-x-auto p-0">
          <div className="border-b border-slate-100 px-4 py-3"><h2 className="font-semibold text-slate-900">Recent security & activity log</h2></div>
          <table className="w-full min-w-[640px]">
            <thead><tr className="border-b border-slate-100"><Th>When</Th><Th>Action</Th><Th>Entity</Th></tr></thead>
            <tbody>
              {audit.map((a) => (
                <tr key={a.id} className="border-b border-slate-50">
                  <Td className="whitespace-nowrap">{fmtDateTime(a.createdAt)}</Td>
                  <Td className="font-medium text-slate-800">{titleCase(a.action.replace(/\./g, " "))}</Td>
                  <Td>{a.entityType}{a.entityId ? ` · ${a.entityId.slice(0, 8)}…` : ""}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
