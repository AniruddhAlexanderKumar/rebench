import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { AppLayout, PublicLayout } from "./components/Layout";
import { Spinner } from "./components/ui";
import {
  AcceptInvitePage, ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage,
} from "./pages/AuthPages";
import {
  ContactPage, FeaturesPage, LandingPage, PricingPage, PrivacyPage, TermsPage, TrackLookupPage, TrackPage,
} from "./pages/Public";
import { OverviewPage } from "./pages/app/Overview";
import { RepairsPage } from "./pages/app/Repairs";
import { RepairDetailPage } from "./pages/app/RepairDetail";
import { CustomersPage } from "./pages/app/Customers";
import { CustomerDetailPage } from "./pages/app/CustomerDetail";
import { DevicesPage } from "./pages/app/Devices";
import { InventoryPage } from "./pages/app/Inventory";
import { SuppliersPage } from "./pages/app/Suppliers";
import { QuotationsPage } from "./pages/app/Quotations";
import { InvoicesPage, PaymentsPage } from "./pages/app/Invoices";
import { ReportsPage } from "./pages/app/Reports";
import { EmployeesPage } from "./pages/app/Employees";
import { SettingsPage } from "./pages/app/Settings";
import { BillingPage } from "./pages/app/Billing";
import { IntelligenceLoginPage } from "./pages/intelligence/IntelligenceLogin";
import { IntelligenceDashboardPage } from "./pages/intelligence/IntelligenceDashboard";

function Protected({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-100">
        <Spinner label="Opening Rebench…" />
      </div>
    );
  }
  if (!me) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route element={<PublicLayout />}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/track" element={<TrackLookupPage />} />
          <Route path="/track/:token" element={<TrackPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/accept-invite" element={<AcceptInvitePage />} />
        </Route>

        {/* Private administrator area — separate auth, outside tenant layouts */}
        <Route path="/intelligence/login" element={<IntelligenceLoginPage />} />
        <Route path="/intelligence/dashboard" element={<IntelligenceDashboardPage />} />

        <Route
          element={
            <Protected>
              <AppLayout />
            </Protected>
          }
        >
          <Route path="/app" element={<OverviewPage />} />
          <Route path="/app/repairs" element={<RepairsPage />} />
          <Route path="/app/repairs/:id" element={<RepairDetailPage />} />
          <Route path="/app/customers" element={<CustomersPage />} />
          <Route path="/app/customers/:id" element={<CustomerDetailPage />} />
          <Route path="/app/devices" element={<DevicesPage />} />
          <Route path="/app/inventory" element={<InventoryPage />} />
          <Route path="/app/suppliers" element={<SuppliersPage />} />
          <Route path="/app/quotations" element={<QuotationsPage />} />
          <Route path="/app/invoices" element={<InvoicesPage />} />
          <Route path="/app/payments" element={<PaymentsPage />} />
          <Route path="/app/reports" element={<ReportsPage />} />
          <Route path="/app/employees" element={<EmployeesPage />} />
          <Route path="/app/billing" element={<BillingPage />} />
          <Route path="/app/settings" element={<SettingsPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}
