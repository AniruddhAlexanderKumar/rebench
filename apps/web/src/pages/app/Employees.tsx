import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MailPlus, UserCheck, UserX } from "lucide-react";
import { ROLES, type Role } from "@rebench/shared";
import { apiGet, apiPatch, apiPost } from "../../lib/api";
import type { Employee } from "../../lib/types";
import { fmtDate, titleCase } from "../../lib/format";
import { useAuth } from "../../context/AuthContext";
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, Input, PageHeader, Select, Spinner, Td, Th } from "../../components/ui";

interface EmployeesResponse {
  employees: Employee[];
  pendingInvites: Array<{ id: string; email: string; role: string; expiresAt: string }>;
}

export function EmployeesPage() {
  const { me, can } = useAuth();
  const [data, setData] = useState<EmployeesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [invite, setInvite] = useState({ email: "", role: "technician" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiGet<EmployeesResponse>("/api/employees"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load employees.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const sendInvite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await apiPost<{inviteUrl:string; emailDelivery:boolean}>("/api/employees/invite", { email: invite.email.trim(), role: invite.role });
      setInviteUrl(result.inviteUrl);
      setNotice(result.emailDelivery ? "Invitation link created; optional email notification sent." : "Invitation created. Copy and share this link securely; it is shown only here and expires in 24 hours.");
      setInvite({ email: "", role: "technician" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send invitation.");
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (emp: Employee, role: Role) => {
    setError(null);
    try {
      await apiPatch(`/api/employees/${emp.id}/role`, { role });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change role.");
    }
  };

  const toggleDisabled = async (emp: Employee) => {
    setError(null);
    try {
      await apiPost(`/api/employees/${emp.id}/${emp.disabledAt ? "enable" : "disable"}`, {});
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update employee.");
    }
  };

  if (!can("employee:manage") && !can("employee:invite")) {
    return (
      <div>
        <PageHeader title="Employees" subtitle="Team management" />
        <EmptyState title="Owners only" body="Only the business owner can manage employees, invitations and roles. Ask your owner if you need access changed." />
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Employees" subtitle={`Your team on the ${me?.plan.name} plan · ${me?.usage.employees ?? 0} active`} />
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          <div className="flex items-center gap-2"><UserCheck className="h-4 w-4 shrink-0" aria-hidden /> {notice}</div>
          {inviteUrl && <div className="mt-2 flex gap-2"><Input readOnly value={inviteUrl} aria-label="Invitation URL" /><Button variant="outline" onClick={() => void navigator.clipboard.writeText(inviteUrl)}>Copy link</Button></div>}
        </div>
      )}

      <Card className="p-5">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900"><MailPlus className="h-5 w-5 text-brand-700" aria-hidden /> Invite an employee</h2>
        <p className="mt-1 text-sm text-slate-500">They'll receive an email invitation to set a password and join your organisation. Plan employee limits are enforced on the server.</p>
        <form onSubmit={sendInvite} className="mt-3 grid gap-3 sm:grid-cols-[1fr_180px_auto] sm:items-end">
          <Field label="Email"><Input type="email" required value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} placeholder="technician@example.com" /></Field>
          <Field label="Role">
            <Select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>
              {ROLES.filter((r) => r !== "owner").map((r) => <option key={r} value={r}>{titleCase(r)}</option>)}
            </Select>
          </Field>
          <Button type="submit" loading={busy}>Send invitation</Button>
        </form>
      </Card>

      {loading ? <Spinner label="Loading employees…" /> : !data || data.employees.length === 0 ? (
        <div className="mt-5"><EmptyState title="No employees found" body="This is unexpected for an owner account — try refreshing." /></div>
      ) : (
        <>
          <Card className="mt-5 overflow-x-auto p-0">
            <table className="w-full min-w-[760px]">
              <thead><tr className="border-b border-slate-100"><Th>Name</Th><Th>Email</Th><Th>Role</Th><Th>Email verified</Th><Th>Joined</Th><Th>Status</Th><Th /></tr></thead>
              <tbody>
                {data.employees.map((emp) => {
                  const isSelf = emp.id === me?.user.id;
                  return (
                    <tr key={emp.id} className="border-b border-slate-50 hover:bg-stone-50">
                      <Td className="font-medium text-slate-900">{emp.name}{isSelf ? <span className="ml-2 text-xs font-normal text-slate-400">(you)</span> : null}</Td>
                      <Td>{emp.email}</Td>
                      <Td>
                        <Select
                          className="w-36"
                          value={emp.role}
                          disabled={isSelf}
                          onChange={(e) => void changeRole(emp, e.target.value as Role)}
                          aria-label={`Role for ${emp.name}`}
                        >
                          {ROLES.map((r) => <option key={r} value={r}>{titleCase(r)}</option>)}
                        </Select>
                      </Td>
                      <Td>{emp.emailVerified ? <Badge className="bg-emerald-100 text-emerald-800">Verified</Badge> : <Badge className="bg-amber-100 text-amber-800">Pending</Badge>}</Td>
                      <Td>{fmtDate(emp.createdAt)}</Td>
                      <Td>{emp.disabledAt ? <Badge className="bg-red-100 text-red-800">Disabled</Badge> : <Badge className="bg-teal-50 text-teal-800">Active</Badge>}</Td>
                      <Td className="text-right">
                        {!isSelf && (
                          <Button variant="ghost" onClick={() => void toggleDisabled(emp)}>
                            {emp.disabledAt ? <><UserCheck className="h-4 w-4" aria-hidden /> Enable</> : <><UserX className="h-4 w-4" aria-hidden /> Disable</>}
                          </Button>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>

          {data.pendingInvites.length > 0 && (
            <Card className="mt-5 p-5">
              <h2 className="font-semibold text-slate-900">Pending invitations</h2>
              <ul className="mt-2 divide-y divide-slate-100">
                {data.pendingInvites.map((inv) => (
                  <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span className="text-slate-700">{inv.email} · {titleCase(inv.role)}</span>
                    <span className="flex items-center gap-2 text-xs text-slate-400">Expires {fmtDate(inv.expiresAt)} <Button variant="ghost" onClick={async () => { await apiPost(`/api/employees/invites/${inv.id}/revoke`, {}); await load(); }}>Revoke</Button></span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
