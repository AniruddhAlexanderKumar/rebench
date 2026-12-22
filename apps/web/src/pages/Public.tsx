import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowRight, CheckCircle2, ClipboardList, FileText, IndianRupee, Package, Receipt,
  Search, Sparkles, TrendingUp, Wrench, ShieldCheck, BellRing, BarChart3, Users,
} from "lucide-react";
import type { PlanInfo } from "@rebench/shared";
import { TICKET_STATUS_LABELS, TICKET_STATUSES } from "@rebench/shared";
import { apiGet, apiPost, downloadFile, ApiClientError } from "../lib/api";
import { fmtDate, formatINR, statusTone, titleCase } from "../lib/format";
import { Badge, Button, Card, ErrorBanner, Field, Input, Spinner } from "../components/ui";

export function usePlans() {
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    apiGet<{ plans: PlanInfo[] }>("/api/billing/plans")
      .then((d) => setPlans(d.plans))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load pricing from the server."))
      .finally(() => setLoading(false));
  }, []);
  return { plans, error, loading };
}

const WORKFLOW = ["received", "diagnosing", "awaiting_customer_approval", "repair_in_progress", "quality_check", "ready_for_collection", "completed"] as const;

export function LandingPage() {
  const { plans } = usePlans();
  return (
    <div>
      {/* Hero */}
      <section className="overflow-hidden bg-gradient-to-b from-white to-stone-100">
        <div className="mx-auto max-w-6xl px-4 pb-14 pt-14 text-center sm:pt-20">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
            <Sparkles className="h-3.5 w-3.5" aria-hidden /> For phone, laptop & electronics repair businesses in India
          </span>
          <h1 className="mx-auto mt-5 max-w-3xl text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
            Repair. Track. Grow.
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-slate-600">
            Rebench runs your whole workshop in one place — customer intake, repair tickets, parts
            inventory, quotations, invoices and payments — with a live tracking link your customers actually use.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Link to="/register" className="inline-flex items-center gap-2 rounded-xl bg-brand-700 px-6 py-3 font-semibold text-white shadow-sm hover:bg-brand-800">
              Create your shop — free <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link to="/pricing" className="rounded-xl border border-slate-300 bg-white px-6 py-3 font-semibold text-slate-700 hover:bg-slate-50">
              See pricing
            </Link>
          </div>
          <p className="mt-3 text-sm text-slate-500">Free plan · No card required · Set up in minutes</p>

          {/* Workflow strip */}
          <div className="mx-auto mt-12 max-w-4xl rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            <p className="mb-4 text-xs font-semibold uppercase tracking-widest text-slate-400">One seamless workflow</p>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {WORKFLOW.map((s, i) => (
                <span key={s} className="flex items-center gap-1.5">
                  <Badge className={statusTone(s)}>{TICKET_STATUS_LABELS[s]}</Badge>
                  {i < WORKFLOW.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-slate-300" aria-hidden />}
                </span>
              ))}
            </div>
            <p className="mt-4 text-sm text-slate-500">
              Intake → diagnosis → quotation approval → repair with parts deducted from stock → invoice → payment → handover.
              Every step is timestamped, and the customer follows along on a secure tracking link.
            </p>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="mx-auto max-w-6xl px-4 py-14">
        <h2 className="text-center text-3xl font-bold text-slate-900">Everything your bench needs</h2>
        <p className="mx-auto mt-2 max-w-2xl text-center text-slate-600">
          Purpose-built for repair work — not a generic invoice tool with a workshop bolted on.
        </p>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { icon: <ClipboardList className="h-6 w-6" />, title: "Repair tickets & Kanban", body: "Ten clear statuses from Received to Completed, with priorities, technician assignment, photos, internal notes and a full status history. Kanban and table views in one." },
            { icon: <Package className="h-6 w-6" />, title: "Inventory that can't drift", body: "Components with SKUs, barcodes and minimum-stock alerts. Using a part on a ticket deducts stock transactionally; cancellations and returns reconcile automatically." },
            { icon: <FileText className="h-6 w-6" />, title: "Quotations with real approval", body: "Labour, parts, taxes and discounts — sent as PDF, approved or rejected by the customer with an explicit approval record. Revisions keep a clean trail." },
            { icon: <Receipt className="h-6 w-6" />, title: "Invoices & payments", body: "Itemised INR invoices converted from approved quotes in one click, partial payments, refunds, balances and PDF downloads." },
            { icon: <Search className="h-6 w-6" />, title: "Customer repair tracking", body: "Customers check status, see approved quotes and invoices, and track warranty — via an expiring, revocable link. Internal notes stay internal." },
            { icon: <BarChart3 className="h-6 w-6" />, title: "Honest business numbers", body: "Dashboard from your real records: active repairs, revenue, outstanding payments, turnaround time, technician workload and low-stock alerts. On paid plans: per-job profitability." },
          ].map((f) => (
            <Card key={f.title} className="p-6">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-700">{f.icon}</span>
              <h3 className="mt-4 font-semibold text-slate-900">{f.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{f.body}</p>
            </Card>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="bg-white py-14">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="text-center text-3xl font-bold text-slate-900">From broken to billed in minutes</h2>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {[
              { n: "1", t: "Register the device", b: "Customer walks in. Create their profile, log the device and the reported problem, snap a photo. A ticket number is issued instantly." },
              { n: "2", t: "Quote, approve, repair", b: "Diagnose, send a PDF quotation, and record the customer's approval. Apply parts from inventory — stock updates itself, correctly." },
              { n: "3", t: "Invoice, collect, hand over", b: "Convert the approved quote to an invoice, record payment (even part-payments), and hand the device back with a warranty tracked in Rebench." },
            ].map((s) => (
              <div key={s.n} className="text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand-700 text-lg font-bold text-white">{s.n}</span>
                <h3 className="mt-4 font-semibold text-slate-900">{s.t}</h3>
                <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-600">{s.b}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing preview */}
      <section className="mx-auto max-w-6xl px-4 py-14">
        <h2 className="text-center text-3xl font-bold text-slate-900">Simple, honest pricing</h2>
        <p className="mt-2 text-center text-slate-600">Prices below are served live by the Rebench billing service.</p>
        <div className="mx-auto mt-8 grid max-w-4xl gap-5 sm:grid-cols-3">
          {plans.map((p) => (
            <Card key={p.id} className={p.id === "pro" ? "border-2 border-brand-600 p-6" : "p-6"}>
              <p className="font-semibold text-slate-900">{p.name}</p>
              <p className="mt-2 text-3xl font-bold text-slate-900">
                {p.monthlyPriceCents === 0 ? "₹0" : formatINR(p.monthlyPriceCents)}
                <span className="text-sm font-medium text-slate-500"> /month</span>
              </p>
              <ul className="mt-4 space-y-1.5 text-sm text-slate-600">
                {p.features.slice(0, 4).map((f) => (
                  <li key={f} className="flex gap-1.5"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />{f}</li>
                ))}
              </ul>
            </Card>
          ))}
          {plans.length === 0 && (
            <p className="col-span-full text-center text-sm text-slate-500">Pricing is loading — see the <Link className="font-semibold text-brand-700" to="/pricing">pricing page</Link> for current plans.</p>
          )}
        </div>
        <div className="mt-8 text-center">
          <Link to="/register" className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-6 py-3 font-semibold text-white hover:bg-slate-700">
            <Wrench className="h-4 w-4" aria-hidden /> Open your workshop
          </Link>
        </div>
      </section>
    </div>
  );
}

export function FeaturesPage() {
  const sections = [
    { icon: <Users className="h-6 w-6" />, title: "Customers & devices", body: "Every customer has a profile with contact details, devices, full repair history, quotations, invoices, outstanding balances and warranty records. Repeat repairs on the same device are flagged automatically — including repeat visits inside warranty." },
    { icon: <Package className="h-6 w-6" />, title: "Component inventory", body: "SKUs, categories, barcodes/QR codes, suppliers, storage locations, cost and selling prices, and a complete movement history. Applying a part to an approved repair deducts stock inside a database transaction; returns and cancellations put it back. Stock can never silently go negative, and anything at or below its minimum level lands on your low-stock alerts." },
    { icon: <FileText className="h-6 w-6" />, title: "Quotations", body: "Labour, replacement parts, services and fees with discounts and your configured tax rate. Send a PDF, record explicit customer approval or rejection (in person, by phone, email or via the tracking link), revise with a numbered trail, and convert to an invoice in one click once approved." },
    { icon: <Receipt className="h-6 w-6" />, title: "Invoicing & payments", body: "Numbered INR invoices with itemised lines, tax breakup, partial payments, refunds and live balances. PDFs are generated server-side from your records. Tax rates are configurable per business — Rebench presents your configured tax fields and does not claim to file GST returns for you." },
    { icon: <BellRing className="h-6 w-6" />, title: "Notifications", body: "Automatic emails when a repair is received, a quotation is ready or approved, parts are awaited, a device is ready for collection, and payments are confirmed. SMS and WhatsApp modules are built as disabled, provider-ready channels until configured." },
    { icon: <ShieldCheck className="h-6 w-6" />, title: "Security & roles", body: "Owner, Manager, Technician and Receptionist roles enforced on the server. Every business sees only its own data. Passwords are hashed, sessions are secure cookies, logins are rate-limited, and sensitive actions are audit-logged." },
  ];
  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-3xl font-bold text-slate-900">Features</h1>
      <p className="mt-2 max-w-2xl text-slate-600">Rebench covers the complete repair lifecycle — no spreadsheets, no registers, no lost quotations.</p>
      <div className="mt-10 grid gap-5 sm:grid-cols-2">
        {sections.map((s) => (
          <Card key={s.title} className="p-6">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-700">{s.icon}</span>
            <h2 className="mt-4 text-lg font-semibold text-slate-900">{s.title}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{s.body}</p>
          </Card>
        ))}
      </div>
      <div className="mt-10 rounded-2xl bg-ink-900 p-8 text-center text-white">
        <h2 className="text-2xl font-bold">Ready to run your workshop on Rebench?</h2>
        <p className="mx-auto mt-2 max-w-xl text-slate-300">Start on the free plan with 20 tickets a month. Upgrade when you grow — limits are enforced fairly, server-side.</p>
        <Link to="/register" className="mt-5 inline-flex items-center gap-2 rounded-xl bg-brand-600 px-6 py-3 font-semibold text-white hover:bg-brand-500">
          Create your shop <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

export function PricingPage() {
  const { plans, error, loading } = usePlans();
  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-center text-3xl font-bold text-slate-900">Pricing</h1>
      <p className="mx-auto mt-2 max-w-xl text-center text-slate-600">
        Per business, billed monthly in INR. Plan limits are enforced on the server — when you hit one, Rebench tells you clearly and lets you upgrade in place.
      </p>
      <div className="mt-6"><ErrorBanner message={error} /></div>
      {loading ? <Spinner label="Loading plans from the billing service…" /> : (
        <>
          <div className="grid gap-5 md:grid-cols-3">
            {plans.map((p) => (
              <Card key={p.id} className={p.id === "pro" ? "relative border-2 border-brand-600 p-6" : "p-6"}>
                {p.id === "pro" && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-brand-700 px-3 py-0.5 text-xs font-bold text-white">Most popular</span>
                )}
                <p className="text-lg font-semibold text-slate-900">{p.name}</p>
                <p className="mt-2 flex items-baseline gap-1">
                  <IndianRupee className="h-5 w-5 text-slate-500" aria-hidden />
                  <span className="text-4xl font-bold text-slate-900">{p.monthlyPriceCents === 0 ? "0" : formatINR(p.monthlyPriceCents).replace("₹", "")}</span>
                  <span className="text-sm text-slate-500">/ month</span>
                </p>
                <ul className="mt-5 space-y-2 text-sm text-slate-700">
                  {p.features.map((f) => (
                    <li key={f} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />{f}</li>
                  ))}
                </ul>
                <Link
                  to="/register"
                  className={p.id === "free"
                    ? "mt-6 block rounded-xl border border-slate-300 py-2.5 text-center font-semibold text-slate-700 hover:bg-slate-50"
                    : "mt-6 block rounded-xl bg-brand-700 py-2.5 text-center font-semibold text-white hover:bg-brand-800"}
                >
                  {p.id === "free" ? "Start free" : `Choose ${p.name}`}
                </Link>
              </Card>
            ))}
          </div>

          <Card className="mt-8 overflow-x-auto p-0">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left">
                  <th className="px-4 py-3 font-semibold text-slate-700">Compare plans</th>
                  {plans.map((p) => <th key={p.id} className="px-4 py-3 font-semibold text-slate-700">{p.name}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {([
                  ["Repair tickets / month", (p: PlanInfo) => (p.ticketsPerMonth === null ? "Unlimited" : String(p.ticketsPerMonth))],
                  ["Employees", (p: PlanInfo) => (p.maxEmployees === null ? "Unlimited" : String(p.maxEmployees))],
                  ["Inventory items", (p: PlanInfo) => (p.maxInventoryItems === null ? "Unlimited" : String(p.maxInventoryItems))],
                  ["Quotations", (p: PlanInfo) => (p.quotations ? "Yes" : "—")],
                  ["Invoicing", (p: PlanInfo) => (p.invoicing ? "Yes" : "—")],
                  ["Customer tracking", (p: PlanInfo) => (p.customerTracking ? "Yes" : "—")],
                  ["Analytics", (p: PlanInfo) => titleCase(p.analytics)],
                  ["Multiple branches", (p: PlanInfo) => (p.multipleBranches ? "Yes" : "—")],
                ] as Array<[string, (p: PlanInfo) => string]>).map(([label, fn]) => (
                  <tr key={label}>
                    <td className="px-4 py-2.5 font-medium text-slate-700">{label}</td>
                    {plans.map((p) => <td key={p.id} className="px-4 py-2.5 text-slate-600">{fn(p)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <p className="mt-4 text-center text-xs text-slate-500">
            Paid plans are billed via Razorpay. During the pilot phase, checkout runs in Razorpay Test Mode until live merchant approval is complete — no real cards are charged in test mode.
          </p>
        </>
      )}
    </div>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Terms of service" updated="22 December 2026">
      <H>1. The service</H>
      <P>Rebench is a web-based workshop-management service for electronics repair businesses: repair tickets, customer and device records, inventory, quotations, invoices, payments tracking and customer repair-status sharing. By creating an account you agree to these terms.</P>
      <H>2. Accounts and roles</H>
      <P>You are responsible for the accuracy of your business information, for inviting only authorised staff, and for keeping login credentials confidential. Business owners control employee access, billing and organisation settings. You must use Rebench only for lawful business purposes.</P>
      <H>3. Your data</H>
      <P>Customer, device, ticket, inventory and financial records you enter belong to your business. We process them solely to operate Rebench for you. You are responsible for having a lawful basis to record your customers' contact details and for honouring their data rights requests; Rebench provides owner tools to export your data and to record deletion requests.</P>
      <H>4. Quotations, invoices and tax</H>
      <P>Quotations and invoices are documents you issue to your customers. Tax rates and labels are configuration you control; Rebench calculates totals from your inputs and does not file tax returns or guarantee regulatory compliance of your documents. Laws differ by business and state — take professional advice for your tax obligations.</P>
      <H>5. Payments and plans</H>
      <P>Paid plans are billed monthly through Razorpay, our payment partner, once live merchant onboarding is complete; until then billing flows may operate in test mode. Plan limits (tickets, employees, inventory, branches) are enforced as described on the pricing page. Cancellation takes effect at the end of the paid period unless stated otherwise.</P>
      <H>6. Availability</H>
      <P>We aim for reliable service but do not guarantee uninterrupted availability. Features may change as the product develops. During the pilot phase, availability and support are provided on a best-effort basis.</P>
      <H>7. Liability</H>
      <P>To the extent permitted by law, Rebench is not liable for indirect or consequential losses arising from use of the service, including losses caused by incorrect data entered by your business or its staff.</P>
      <H>8. Changes</H>
      <P>We may update these terms; material changes will be announced in the product or by email before they take effect.</P>
    </LegalShell>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Privacy policy" updated="22 December 2026">
      <H>What we collect</H>
      <P>Account data (name, email, phone, hashed password), the business records you create (customers, devices, tickets, photos you upload, inventory, quotations, invoices, payments), usage and security logs (sign-in times, audit events), and billing identifiers from Razorpay. We never log your password or card details — payments are handled by Razorpay.</P>
      <H>How we use it</H>
      <P>To operate your workshop workspace, send transactional emails (verification, password resets, repair and payment notifications to your customers where you have their addresses), enforce plan limits, prevent abuse, and improve reliability.</P>
      <H>Customer tracking links</H>
      <P>When your staff creates a tracking link for a repair, anyone holding that secret link can see a limited view: repair status, device type/model, approved quotation totals, invoice balances and warranty dates. Internal notes, costs and other customers' data are never exposed. Links expire and can be revoked by your staff at any time.</P>
      <H>Sharing</H>
      <P>We do not sell personal data. Data is shared only with processors needed to run Rebench (hosting, database, email delivery, Razorpay for subscriptions) and where required by law.</P>
      <H>Retention and your rights</H>
      <P>Data is retained while your workspace is active. Business owners can export all workspace data at any time and request deletion from organisation settings; deletion requests are recorded and processed under our retention schedule. Individuals may contact their repair shop (the data controller for customer records) or us about access, correction and deletion.</P>
      <H>Security</H>
      <P>Passwords are stored salted and hashed, sessions use secure httpOnly cookies, access is role-based and tenant-isolated, and sensitive actions are audit-logged. No system is perfectly secure; please report suspected issues to us promptly.</P>
      <H>Contact</H>
      <P>Questions about privacy: use the contact page.</P>
    </LegalShell>
  );
}

export function ContactPage() {
  const [sent, setSent] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", subject: "", message: "" });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const to = "support@rebench.example";
    const href = `mailto:${to}?subject=${encodeURIComponent(`[Rebench] ${form.subject}`)}&body=${encodeURIComponent(`${form.message}\n\n— ${form.name} <${form.email}>`)}`;
    window.location.href = href;
    setSent(true);
  };
  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <h1 className="text-3xl font-bold text-slate-900">Contact us</h1>
      <p className="mt-2 text-slate-600">Questions about Rebench, pricing, or getting your shop set up? Send us a message.</p>
      <Card className="mt-6 p-6">
        {sent ? (
          <p className="flex items-center gap-2 text-sm text-slate-700">
            <CheckCircle2 className="h-5 w-5 text-brand-700" aria-hidden />
            Your mail app should have opened with your message addressed to us — just press send there.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field label="Your name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Email"><Input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Subject"><Input required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
            <Field label="Message"><textarea required rows={5} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></Field>
            <Button type="submit" className="w-full">Send message</Button>
            <p className="text-center text-xs text-slate-400">Opens your email app addressed to the Rebench team.</p>
          </form>
        )}
      </Card>
    </div>
  );
}

function LegalShell({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold text-slate-900">{title}</h1>
      <p className="mt-1 text-sm text-slate-500">Last updated {updated}</p>
      <div className="mt-6">{children}</div>
    </div>
  );
}
function H({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-7 text-lg font-semibold text-slate-900">{children}</h2>;
}
function P({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 text-sm leading-relaxed text-slate-600">{children}</p>;
}

// ── Customer tracking ────────────────────────────────────────────────────────
export function TrackLookupPage() {
  const [token, setToken] = useState("");
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <Card className="p-8 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
          <Search className="h-7 w-7" aria-hidden />
        </span>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">Track your repair</h1>
        <p className="mt-2 text-sm text-slate-600">
          Enter the tracking code from the link your repair shop shared with you. It looks like a long
          random code in the address: <span className="font-mono text-xs">/track/…</span>
        </p>
        <form
          className="mt-5 flex gap-2"
          onSubmit={(e) => { e.preventDefault(); if (token.trim()) navigate(`/track/${token.trim()}`); }}
        >
          <Input placeholder="Paste your tracking code" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Tracking code" />
          <Button type="submit">Track</Button>
        </form>
      </Card>
    </div>
  );
}

interface TrackingView {
  organisation: { name: string; phone?: string | null; email?: string | null } | null;
  ticket: {
    number: string; status: string; reportedProblem: string;
    estimatedCompletionAt?: string | null; createdAt: string; completedAt?: string | null;
    warrantyExpiresAt?: string | null; warrantyMonths: number;
    device: { type: string; manufacturer?: string | null; model?: string | null } | null;
  };
  customerName: string | null;
  quotations: Array<{ id: string; number: string; status: string; totalCents: number; validUntil?: string | null }>;
  invoices: Array<{ id: string; number: string; status: string; totalCents: number; amountPaidCents: number; balanceCents: number }>;
}

export function TrackPage() {
  const { token } = useParams();
  const [data, setData] = useState<TrackingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [approverName, setApproverName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const d = await apiGet<TrackingView>(`/api/public/tickets/${token}`);
      setData(d);
      setError(null);
    } catch (e) {
      setData(null);
      setError(e instanceof ApiClientError && e.status === 404
        ? "This tracking link is invalid, expired or was revoked. Please ask your repair shop for a fresh link."
        : e instanceof Error ? e.message : "Could not load your repair.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [token]);

  const act = async (quoteId: string, action: "approve" | "reject") => {
    if (!token) return;
    setBusyId(quoteId);
    setError(null);
    try {
      if (action === "approve") {
        if (!approverName.trim()) { setError("Please enter your name to record approval."); return; }
        await apiPost(`/api/public/tickets/${token}/quotations/${quoteId}/approve`, { approvedByName: approverName.trim() });
        setNotice("Quotation approved — thank you! The shop has been notified.");
      } else {
        await apiPost(`/api/public/tickets/${token}/quotations/${quoteId}/reject`, {});
        setNotice("Quotation rejected — the shop has been notified and will contact you.");
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusyId(null);
    }
  };

  if (!token) return <TrackLookupPage />;
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      {loading && <Spinner label="Loading your repair…" />}
      <ErrorBanner message={error} onClose={() => setError(null)} />
      {notice && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> {notice}
        </div>
      )}
      {data && (
        <>
          <div className="text-center">
            <p className="text-sm font-medium text-slate-500">{data.organisation?.name ?? "Your repair shop"}</p>
            <h1 className="mt-1 text-3xl font-bold text-slate-900">Repair {data.ticket.number}</h1>
            <div className="mt-3"><Badge className={statusTone(data.ticket.status)}>{titleCase(data.ticket.status)}</Badge></div>
          </div>

          <Card className="mt-6 p-6">
            <h2 className="font-semibold text-slate-900">Your device</h2>
            <p className="mt-1 text-sm text-slate-700">
              {[data.ticket.device?.manufacturer, data.ticket.device?.model].filter(Boolean).join(" ") || data.ticket.device?.type || "Device"}
              {data.ticket.device?.type ? ` (${titleCase(data.ticket.device.type)})` : ""}
            </p>
            <p className="mt-3 text-sm text-slate-600"><span className="font-medium text-slate-800">Reported problem:</span> {data.ticket.reportedProblem}</p>
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-xl bg-stone-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Received</p>
                <p className="mt-0.5 font-medium text-slate-800">{fmtDate(data.ticket.createdAt)}</p>
              </div>
              <div className="rounded-xl bg-stone-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Estimated completion</p>
                <p className="mt-0.5 font-medium text-slate-800">{data.ticket.estimatedCompletionAt ? fmtDate(data.ticket.estimatedCompletionAt) : "To be confirmed after diagnosis"}</p>
              </div>
              {data.ticket.completedAt && (
                <div className="rounded-xl bg-stone-50 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Completed</p>
                  <p className="mt-0.5 font-medium text-slate-800">{fmtDate(data.ticket.completedAt)}</p>
                </div>
              )}
              {data.ticket.warrantyExpiresAt && (
                <div className="rounded-xl bg-emerald-50 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-600">Warranty until</p>
                  <p className="mt-0.5 font-medium text-emerald-900">{fmtDate(data.ticket.warrantyExpiresAt)} ({data.ticket.warrantyMonths} months)</p>
                </div>
              )}
            </div>
            {/* status progress */}
            <div className="mt-6">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Progress</p>
              <div className="flex flex-wrap gap-1.5">
                {TICKET_STATUSES.filter((s) => s !== "cancelled").map((s) => (
                  <span
                    key={s}
                    className={
                      s === data.ticket.status
                        ? "rounded-full bg-brand-700 px-2.5 py-1 text-xs font-bold text-white"
                        : "rounded-full bg-stone-100 px-2.5 py-1 text-xs text-slate-500"
                    }
                  >
                    {TICKET_STATUS_LABELS[s]}
                  </span>
                ))}
              </div>
            </div>
          </Card>

          {data.quotations.length > 0 && (
            <Card className="mt-4 p-6">
              <h2 className="font-semibold text-slate-900">Quotations</h2>
              <div className="mt-3 space-y-3">
                {data.quotations.map((q) => (
                  <div key={q.id} className="rounded-xl border border-slate-100 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm"><span className="font-semibold text-slate-900">{q.number}</span>{" "}
                        <Badge className={statusTone(q.status)}>{titleCase(q.status)}</Badge></p>
                      <p className="font-semibold text-slate-900">{formatINR(q.totalCents)}</p>
                    </div>
                    {q.status === "sent" && (
                      <div className="mt-3 space-y-2">
                        <Field label="Your name (to record approval)">
                          <Input value={approverName} onChange={(e) => setApproverName(e.target.value)} placeholder="e.g. Asha Verma" />
                        </Field>
                        <div className="flex gap-2">
                          <Button loading={busyId === q.id} onClick={() => void act(q.id, "approve")}>Approve quotation</Button>
                          <Button variant="outline" loading={busyId === q.id} onClick={() => void act(q.id, "reject")}>Reject</Button>
                        </div>
                        <p className="text-xs text-slate-400">Approval is recorded with your name and timestamp — nothing proceeds without it.</p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {data.invoices.length > 0 && (
            <Card className="mt-4 p-6">
              <h2 className="font-semibold text-slate-900">Invoices</h2>
              <div className="mt-3 space-y-3">
                {data.invoices.map((inv) => (
                  <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 p-4">
                    <div>
                      <p className="text-sm"><span className="font-semibold text-slate-900">{inv.number}</span>{" "}
                        <Badge className={statusTone(inv.status)}>{titleCase(inv.status)}</Badge></p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Total {formatINR(inv.totalCents)} · Paid {formatINR(inv.amountPaidCents)} · Balance {formatINR(inv.balanceCents)}
                      </p>
                    </div>
                    <Button variant="outline" onClick={() => void downloadFile(`/api/public/tickets/${token}/invoices/${inv.id}/pdf`, `${inv.number}.pdf`)}>
                      Invoice PDF
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <p className="mt-6 text-center text-xs text-slate-400">
            This page shows only your own repair. Questions? Contact {data.organisation?.name ?? "your shop"}
            {data.organisation?.phone ? ` at ${data.organisation.phone}` : ""}.
          </p>
          <p className="mt-2 flex items-center justify-center gap-1 text-center text-xs text-slate-400">
            <TrendingUp className="h-3.5 w-3.5" aria-hidden /> Powered by Rebench
          </p>
        </>
      )}
    </div>
  );
}
