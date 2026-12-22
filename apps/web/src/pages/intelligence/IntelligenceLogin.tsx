import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { KeyRound, ShieldCheck, Smartphone } from "lucide-react";
import { Logo } from "../../components/Layout";
import { Button, Card, ErrorBanner, Field, Input, Spinner } from "../../components/ui";
import {
  intelChangePassword,
  intelLogin,
  intelMe,
  intelMfaSetup,
  intelMfaVerify,
  intelMfaVerifySetup,
} from "../../lib/intelligence";

type Step = "loading" | "login" | "mfa" | "change" | "setup";

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong. Please try again.";
}

/**
 * Restricted administrator sign-in. Steps: password → (forced change on first
 * login) → TOTP enrolment → TOTP verification on subsequent logins.
 */
export function IntelligenceLoginPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("loading");
  const [email, setEmail] = useState("kaniruddh14962@gmail.com");
  const [password, setPassword] = useState("");
  const [preAuthToken, setPreAuthToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    intelMe()
      .then(({ admin }) => {
        if (admin.ready) navigate("/intelligence/dashboard", { replace: true });
        else if (admin.mustChangePassword) setStep("change");
        else if (!admin.mfaEnabled) setStep("setup");
        else setStep("login");
      })
      .catch(() => setStep("login"));
  }, [navigate]);

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await intelLogin(email.trim(), password);
      if (res.requiresMfa && res.preAuthToken) {
        setPreAuthToken(res.preAuthToken);
        setStep("mfa");
      } else if (res.admin?.mustChangePassword) {
        setCurrentPassword(password);
        setStep("change");
      } else if (res.admin && !res.admin.mfaEnabled) {
        setStep("setup");
      } else {
        navigate("/intelligence/dashboard");
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const submitMfa = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await intelMfaVerify(preAuthToken, mfaCode.trim());
      navigate("/intelligence/dashboard");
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
      setNotice("Password changed. Now set up two-factor authentication to continue.");
      setStep("setup");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const startSetup = async () => {
    setBusy(true); setError(null);
    try {
      setSetupData(await intelMfaSetup());
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const submitSetup = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await intelMfaVerifySetup(setupCode.trim());
      navigate("/intelligence/dashboard");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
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
              </form>
            )}

            {step === "mfa" && (
              <form onSubmit={submitMfa} className="space-y-4">
                <p className="flex items-start gap-2 text-sm text-slate-500">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />
                  Password accepted. Enter the 6-digit code from your authenticator app to finish signing in.
                </p>
                <Field label="Verification code">
                  <Input required inputMode="numeric" autoComplete="one-time-code" placeholder="123456" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} />
                </Field>
                <Button type="submit" loading={busy} className="w-full">Verify & open dashboard</Button>
                <button type="button" className="w-full text-center text-sm font-medium text-brand-700 hover:underline" onClick={() => { setStep("login"); setMfaCode(""); setError(null); }}>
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

            {step === "setup" && (
              <div className="space-y-4">
                <p className="flex items-start gap-2 text-sm text-slate-500">
                  <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />
                  Set up two-factor authentication (required before dashboard access). Add the secret below to your authenticator app, then confirm with a one-time code.
                </p>
                {!setupData ? (
                  <Button type="button" loading={busy} className="w-full" onClick={() => void startSetup()}>Generate authenticator secret</Button>
                ) : (
                  <form onSubmit={submitSetup} className="space-y-4">
                    <Field label="Authenticator secret (paste into your app)">
                      <Input readOnly value={setupData.secret} onFocus={(e) => e.target.select()} />
                    </Field>
                    <Field label="Or use this otpauth URL" hint="Keep this secret private — anyone with it can generate sign-in codes.">
                      <Input readOnly value={setupData.otpauthUrl} onFocus={(e) => e.target.select()} />
                    </Field>
                    <Field label="Confirm with a 6-digit code">
                      <Input required inputMode="numeric" autoComplete="one-time-code" placeholder="123456" value={setupCode} onChange={(e) => setSetupCode(e.target.value)} />
                    </Field>
                    <Button type="submit" loading={busy} className="w-full">Enable 2FA & open dashboard</Button>
                  </form>
                )}
              </div>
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
