import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  BarChart3, CreditCard, FileText, KeyRound, LayoutDashboard, LogOut, Menu, Package,
  Receipt, Settings, Truck, Users, UserPlus, Wrench, X, ClipboardList, MonitorSmartphone,
  Building2,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { cn } from "./cn";
import { titleCase } from "../lib/format";

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="Rebench home">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
        <Wrench className="h-5 w-5" aria-hidden />
      </span>
      <span className="leading-tight">
        <span className={cn("flex items-baseline gap-1.5 text-lg font-bold tracking-tight", dark ? "text-white" : "text-slate-900")}>
          Rebench
          <span className={cn("text-[11px] font-medium", dark ? "text-slate-400" : "text-slate-400")}>by Aᴷ</span>
        </span>
        <span className={cn("block text-[10px] font-semibold uppercase tracking-widest", dark ? "text-teal-300" : "text-brand-700")}>
          Repair · Track · Grow
        </span>
      </span>
    </Link>
  );
}

export function PublicLayout() {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-screen flex-col bg-stone-100">
      <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Logo />
          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex" aria-label="Main">
            <Link className="hover:text-brand-700" to="/features">Features</Link>
            <Link className="hover:text-brand-700" to="/pricing">Pricing</Link>
            <Link className="hover:text-brand-700" to="/track">Track a repair</Link>
            <Link className="hover:text-brand-700" to="/contact">Contact</Link>
          </nav>
          <div className="hidden items-center gap-2 md:flex">
            {me ? (
              <Link to="/app" className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800">
                Open Rebench
              </Link>
            ) : (
              <>
                <Link to="/login" className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Log in</Link>
                <Link to="/register" className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800">
                  Start free
                </Link>
              </>
            )}
          </div>
          <button className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden" onClick={() => setOpen(!open)} aria-label="Toggle menu">
            {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
        {open && (
          <nav className="border-t border-slate-100 px-4 py-3 md:hidden" aria-label="Mobile">
            <div className="flex flex-col gap-1 text-sm font-medium text-slate-700">
              <Link onClick={() => setOpen(false)} className="rounded-lg px-3 py-2 hover:bg-slate-100" to="/features">Features</Link>
              <Link onClick={() => setOpen(false)} className="rounded-lg px-3 py-2 hover:bg-slate-100" to="/pricing">Pricing</Link>
              <Link onClick={() => setOpen(false)} className="rounded-lg px-3 py-2 hover:bg-slate-100" to="/track">Track a repair</Link>
              <Link onClick={() => setOpen(false)} className="rounded-lg px-3 py-2 hover:bg-slate-100" to="/contact">Contact</Link>
              {me ? (
                <Link onClick={() => setOpen(false)} className="rounded-lg bg-brand-700 px-3 py-2 font-semibold text-white" to="/app">Open Rebench</Link>
              ) : (
                <>
                  <Link onClick={() => setOpen(false)} className="rounded-lg px-3 py-2 hover:bg-slate-100" to="/login">Log in</Link>
                  <Link onClick={() => setOpen(false)} className="rounded-lg bg-brand-700 px-3 py-2 font-semibold text-white" to="/register">Start free</Link>
                </>
              )}
            </div>
          </nav>
        )}
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t border-slate-800 bg-ink-900 text-slate-300">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-3">
          <div>
            <Logo dark />
            <p className="mt-3 max-w-xs text-sm text-slate-400">
              The operating system for independent electronics repair businesses in India.
            </p>
          </div>
          <nav className="text-sm" aria-label="Product">
            <p className="mb-3 font-semibold text-white">Product</p>
            <ul className="space-y-2">
              <li><Link to="/features" className="hover:text-white">Features</Link></li>
              <li><Link to="/pricing" className="hover:text-white">Pricing</Link></li>
              <li><Link to="/track" className="hover:text-white">Track a repair</Link></li>
              <li><Link to="/register" className="hover:text-white">Create your shop</Link></li>
            </ul>
          </nav>
          <nav className="text-sm" aria-label="Company">
            <p className="mb-3 font-semibold text-white">Company</p>
            <ul className="space-y-2">
              <li><Link to="/terms" className="hover:text-white">Terms of service</Link></li>
              <li><Link to="/privacy" className="hover:text-white">Privacy policy</Link></li>
              <li><Link to="/contact" className="hover:text-white">Contact</Link></li>
            </ul>
          </nav>
        </div>
        <div className="border-t border-slate-800 py-4 text-center text-xs text-slate-500">
          © {new Date().getFullYear()} Rebench · A product by Aᴷ
        </div>
      </footer>
    </div>
  );
}

interface NavItem { to: string; label: string; icon: ReactNode; permission?: string }

export function AppLayout() {
  const { me, logout, can } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const items: NavItem[] = [
    { to: "/app", label: "Overview", icon: <LayoutDashboard className="h-5 w-5" />, permission: "report:basic" },
    { to: "/app/repairs", label: "Repairs", icon: <ClipboardList className="h-5 w-5" />, permission: "ticket:read" },
    { to: "/app/customers", label: "Customers", icon: <Users className="h-5 w-5" />, permission: "customer:read" },
    { to: "/app/devices", label: "Devices", icon: <MonitorSmartphone className="h-5 w-5" />, permission: "device:read" },
    { to: "/app/inventory", label: "Inventory", icon: <Package className="h-5 w-5" />, permission: "inventory:read" },
    { to: "/app/suppliers", label: "Suppliers", icon: <Truck className="h-5 w-5" />, permission: "supplier:manage" },
    { to: "/app/quotations", label: "Quotations", icon: <FileText className="h-5 w-5" />, permission: "quote:read" },
    { to: "/app/invoices", label: "Invoices", icon: <Receipt className="h-5 w-5" />, permission: "invoice:read" },
    { to: "/app/payments", label: "Payments", icon: <CreditCard className="h-5 w-5" />, permission: "payment:read" },
    { to: "/app/reports", label: "Reports", icon: <BarChart3 className="h-5 w-5" />, permission: "report:basic" },
    { to: "/app/employees", label: "Employees", icon: <UserPlus className="h-5 w-5" />, permission: "employee:manage" },
    { to: "/app/billing", label: "Billing", icon: <KeyRound className="h-5 w-5" />, permission: "org:billing" },
    { to: "/app/settings", label: "Settings", icon: <Settings className="h-5 w-5" />, permission: "org:settings" },
  ].filter((i) => !i.permission || can(i.permission));

  const nav = (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="App">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === "/app"}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
              isActive ? "bg-brand-600 text-white shadow-sm" : "text-slate-300 hover:bg-white/10 hover:text-white",
            )
          }
        >
          {item.icon}
          {item.label}
        </NavLink>
      ))}
    </nav>
  );

  const userBox = (
    <div className="border-t border-white/10 p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">
          {(me?.user.name ?? "?").slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{me?.user.name}</p>
          <p className="truncate text-xs text-slate-400">{titleCase(me?.user.role ?? "")} · {me?.plan.name} plan</p>
        </div>
        <button
          aria-label="Log out"
          className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white"
          onClick={async () => { await logout(); navigate("/login"); }}
        >
          <LogOut className="h-5 w-5" />
        </button>
      </div>
      {me && !me.user.emailVerified && (
        <p className="mt-3 rounded-lg bg-amber-400/15 px-3 py-2 text-xs text-amber-200">
          Email not verified yet — check your inbox for the verification link.
        </p>
      )}
      <p className="mt-3 text-[11px] text-slate-500">A product by Aᴷ</p>
    </div>
  );

  return (
    <div className="min-h-screen bg-stone-100 lg:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-ink-900 lg:flex">
        <div className="px-4 pt-5"><Logo dark /></div>
        <div className="px-5 pt-3">
          <p className="flex items-center gap-1.5 truncate text-xs text-slate-400">
            <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{me?.organisation.name}</span>
          </p>
        </div>
        {nav}
        {userBox}
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button className="absolute inset-0 bg-slate-900/60" onClick={() => setOpen(false)} aria-label="Close menu" />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-ink-900 shadow-xl">
            <div className="flex items-center justify-between px-4 pt-5">
              <Logo dark />
              <button onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-2 text-slate-300 hover:bg-white/10">
                <X className="h-5 w-5" />
              </button>
            </div>
            {nav}
            {userBox}
          </aside>
        </div>
      )}

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Open menu" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100">
            <Menu className="h-6 w-6" />
          </button>
          <Logo />
          <span className="ml-auto rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700">{me?.plan.name}</span>
        </header>
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
