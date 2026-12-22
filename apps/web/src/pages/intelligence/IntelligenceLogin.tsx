import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { KeyRound } from "lucide-react";
import { Logo } from "../../components/Layout";
import { Button, Card, ErrorBanner, Field, Input, Spinner } from "../../components/ui";
import {
  intelChangePassword,
  intelForgotPassword,
  intelLogin,
  intelMe,
  intelResetPassword,
} from "../../lib/intelligence";

type Step = "loading" | "login" | "change" | "forgot" | "reset";

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong. Please try again.";
}

/**
 * Restricted administrator sign-in. Steps: password → (forced change on first
 * login) → dashboard. Password recovery via emailed reset link.
 */
export function IntelligenceLoginPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("loading");
  const [email, setEmail] = useState("kaniruddh14962@gmail.com");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (token) {
      setResetToken(token);
      setStep("reset");
      return;
    }
    intelMe()
      .then(({ admin }) => {
        if (admin.ready) navigate("/intelligence/dashboard", { replace: true });
        else if (admin.mustChangePassword) setStep("change");
        else setStep("login");
      })
      .catch(() => setStep("login"));
  }, [navigate]);

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await intelLogin(email.trim(), password);
      if (res.admin.mustChangePassword) {
        setCurrentPassword(password);
        setStep("change");
      } else {
        navigate("/intelligence/dashboard");
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const submitChange = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setBusy(true); setError(null);
    try {
      await intelChangePassword(currentPassword, newPassword);
      navigate("/intelligence/dashboard");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const submitForgot = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await intelForgotPassword(email.trim());
      setNotice(res.message);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setBusy(true); setError(null);
    try {
      await intelResetPassword(resetToken, newPassword);
      setNotice("Password reset. Sign in with your new password.");
      setResetToken("");
      setNewPassword("");
      setConfirmPassword("");
      setStep("login");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const backToLogin = () => {
    setStep("login");
    setError(null);
  };

  return (
    <div className="flex min-h-screen flex-col bg-ink-900">
      <header className="border-b border-white/10">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Logo dark />
          <span className="hidden text-sm text-slate-400 sm:block">Restricted administrator access</span>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="mb-5 text-center">
            <h1 className="text-2xl font-bold tracking-tight text-white">Rebench Intelligence</h1>
            <p className="mt-1 text-sm text-slate-400">
              Private platform analytics · <span className="text-slate-300">by Aᴷ</span>
            </p>
          </div>

          <Card className="p-6">
            <ErrorBanner message={error} onClose={() => setError(null)} />
            {notice && (
              <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
                {notice}
              </div>
            )}

            {step === "loading" && <Spinner label="Checking your administrator session…" />}

            {step === "login" && (
              <form onSubmit={submitLogin} className="space-y-4">
                <p className="flex items-start gap-2 text-sm text-slate-500">
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />
                  Sign in with the authorised Intelligence administrator account. Normal Rebench accounts cannot access this area.
                </p>
                <Field label="Administrator email">
                  <Input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
                </Field>
                <Field label="Password">
                  <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
                <Button type="submit" loading={busy} className="w-full">Sign in to Intelligence</Button>
                <button
                  type="button"
                  className="w-full text-center text-sm font-medium text-brand-700 hover:underline"
                  onClick={() => { setStep("forgot"); setError(null); setNotice(null); }}
                >
                  Forgot your password?
                </button>
              </form>
            )}

            {step === "forgot" && (
              <form onSubmit={submitForgot} className="space-y-4">
                <p className="flex items-start gap-2 text-sm text-slate-500">
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />
                  Enter the administrator email and we will send a secure password-reset link (valid for 1 hour) if an account exists.
                </p>
                <Field label="Administrator email">
                  <Input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
                </Field>
                <Button type="submit" loading={busy} className="w-full">Send reset link</Button>
                <button type="button" className="w-full text-center text-sm font-medium text-brand-700 hover:underline" onClick={backToLogin}>
                  Back to sign-in
                </button>
              </form>
            )}

            {step === "reset" && (
              <form onSubmit={submitReset} className="space-y-4">
                <p className="flex items-start gap-2 text-sm text-slate-500">
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />
                  Choose a new password (12+ characters). You will need to sign in again afterwards.
                </p>
                <Field label="New password">
                  <Input type="password" required minLength={12} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                </Field>
                <Field label="Confirm new password">
                  <Input type="password" required minLength={12} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
                </Field>
                <Button type="submit" loading={busy} className="w-full">Reset password</Button>
                <button type="button" className="w-full text-center text-sm font-medium text-brand-700 hover:underline" onClick={backToLogin}>
                  Back to sign-in
                </button>
              </form>
            )}

            {step === "change" && (
              <form onSubmit={submitChange} className="space-y-4">
                <p className="flex items-start gap-2 text-sm text-slate-500">
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />
                  This is your first Intelligence sign-in. Choose a new, strong password (12+ characters) to continue — the initial password is retired immediately.
                </p>
                <Field label="Current (initial) password">
                  <Input type="password" required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
                </Field>
                <Field label="New password">
                  <Input type="password" required minLength={12} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                </Field>
                <Field label="Confirm new password">
                  <Input type="password" required minLength={12} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
                </Field>
                <Button type="submit" loading={busy} className="w-full">Change password & continue</Button>
              </form>
            )}
          </Card>

          <p className="mt-4 text-center text-xs text-slate-500">
            Authorised administrators only — every attempt is audit-logged.{" "}
            <Link to="/" className="font-medium text-slate-300 hover:underline">Back to Rebench</Link>
          </p>
          <p className="mt-1 text-center text-xs text-slate-600">A product by Aᴷ</p>
        </div>
      </main>
    </div>
  );
}
