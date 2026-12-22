import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, Wrench } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiGet, apiPost, ApiClientError } from "../lib/api";
import { Button, Card, ErrorBanner, Field, Input, Spinner } from "../components/ui";

function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="mb-6 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white">
          <Wrench className="h-6 w-6" aria-hidden />
        </span>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">{title}</h1>
        <p className="mt-1 text-sm text-slate-600">{subtitle}</p>
      </div>
      <Card className="p-6">{children}</Card>
    </div>
  );
}

function errMsg(e: unknown): string {
  if (e instanceof ApiClientError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong. Please try again.";
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await login(email.trim(), password);
      navigate(params.get("next") ?? "/app");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Welcome back" subtitle="Log in to your Rebench workshop.">
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourshop.in" /></Field>
        <Field label="Password"><Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" /></Field>
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-500">New to Rebench?</span>
          <Link to="/register" className="font-semibold text-brand-700 hover:underline">Create your shop</Link>
        </div>
        <Button type="submit" loading={busy} className="w-full">Log in</Button>
        <p className="text-center text-sm">
          <Link to="/forgot-password" className="font-medium text-brand-700 hover:underline">Forgot your password?</Link>
        </p>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { register, me } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ businessName: "", ownerName: "", email: "", phone: "", password: "" });
  const [analyticsOptIn, setAnalyticsOptIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (me) navigate("/app", { replace: true });
  }, [me, navigate]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await register({
        businessName: form.businessName.trim(),
        ownerName: form.ownerName.trim(),
        email: form.email.trim(),
        password: form.password,
        phone: form.phone.trim() || undefined,
        analyticsOptIn,
      });
      navigate("/app");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Create your repair business" subtitle="Free plan included — 20 repair tickets a month, no card required.">
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form onSubmit={submit} className="space-y-4">
        <Field label="Business name"><Input required value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} placeholder="e.g. Sharma Mobile Care" /></Field>
        <Field label="Your name"><Input required autoComplete="name" value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} placeholder="e.g. Rohan Sharma" /></Field>
        <Field label="Work email"><Input type="email" required autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@yourshop.in" /></Field>
        <Field label="Phone (optional)"><Input type="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 …" /></Field>
        <Field label="Password" hint="Minimum 8 characters.">
          <Input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <label className="flex items-start gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-brand-700"
            checked={analyticsOptIn}
            onChange={(e) => setAnalyticsOptIn(e.target.checked)}
          />
          <span>
            Share fully anonymised repair statistics for industry benchmarking (optional). No customer or invoice
            details are shared, small groups are suppressed, and you can withdraw anytime in Settings.
          </span>
        </label>
        <Button type="submit" loading={busy} className="w-full">Create business & open Rebench</Button>
        <p className="text-center text-sm text-slate-600">
          Already have an account? <Link to="/login" className="font-semibold text-brand-700 hover:underline">Log in</Link>
        </p>
        <p className="text-center text-xs text-slate-400">
          By continuing you agree to the <Link to="/terms" className="underline">Terms</Link> and <Link to="/privacy" className="underline">Privacy Policy</Link>.
        </p>
      </form>
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"busy" | "ok" | "error">("busy");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) { setState("error"); setError("No verification token in this link."); return; }
    apiPost("/api/auth/verify-email", { token })
      .then(() => setState("ok"))
      .catch((e: unknown) => { setState("error"); setError(errMsg(e)); });
  }, [token]);

  return (
    <AuthShell title="Verify your email" subtitle="Confirming your Rebench account.">
      {state === "busy" && <Spinner label="Verifying…" />}
      {state === "ok" && (
        <div className="text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden />
          <p className="mt-3 font-medium text-slate-800">Email verified — welcome to Rebench!</p>
          <Link to="/app" className="mt-4 inline-block rounded-lg bg-brand-700 px-5 py-2.5 font-semibold text-white hover:bg-brand-800">Open your workshop</Link>
        </div>
      )}
      {state === "error" && <ErrorBanner message={error ?? "Verification failed."} />}
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await apiPost("/api/auth/forgot-password", { email: email.trim() });
      setSent(true);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Reset your password" subtitle="We'll email you a secure reset link.">
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {sent ? (
        <p className="flex items-start gap-2 text-sm text-slate-700">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" aria-hidden />
          If an account exists for that email, a reset link is on its way. Check your inbox (and spam folder).
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Button type="submit" loading={busy} className="w-full">Send reset link</Button>
          <p className="text-center text-sm"><Link to="/login" className="font-medium text-brand-700 hover:underline">Back to log in</Link></p>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await apiPost("/api/auth/reset-password", { token, newPassword: password });
      navigate("/login?reset=1");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Choose a new password" subtitle="Your reset link is single-use.">
      <ErrorBanner message={error} onClose={() => setError(null)} />
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password" hint="Minimum 8 characters.">
          <Input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" loading={busy} className="w-full">Set new password</Button>
      </form>
    </AuthShell>
  );
}

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const navigate = useNavigate();
  const [info, setInfo] = useState<{ email: string; role: string; organisationName: string } | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) { setError("No invitation token in this link."); return; }
    apiPost<{ email: string; role: string; organisationName: string }>("/api/auth/invite-info", { token })
      .then(setInfo)
      .catch((e: unknown) => setError(errMsg(e)));
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await apiPost("/api/auth/accept-invite", { token, name: name.trim(), password });
      navigate("/app");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Join your team on Rebench" subtitle={info ? `You've been invited to ${info.organisationName} as ${info.role}.` : "Loading your invitation…"}>
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {info && (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email (from invitation)"><Input value={info.email} disabled /></Field>
          <Field label="Your name"><Input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
          <Field label="Choose a password" hint="Minimum 8 characters.">
            <Input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" loading={busy} className="w-full">Accept invite & open Rebench</Button>
        </form>
      )}
      {!info && !error && <Spinner label="Checking invitation…" />}
    </AuthShell>
  );
}
