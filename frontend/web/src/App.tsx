import { Box, Spinner } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AccountProvider } from "@/account/AccountContext";
import { useAuth } from "@/auth/AuthContext";
import { SettingsLayout } from "@/components/layout/SettingsLayout";
import { TopbarShell } from "@/components/layout/TopbarShell";
import { legacyRedirects } from "@/nav";
import { DashboardPage } from "@/pages/DashboardPage";
import { AccountPage } from "@/pages/AccountPage";
import { ActivityPage } from "@/pages/ActivityPage";
import { AutobidPage } from "@/pages/AutobidPage";
import { BidsPage } from "@/pages/BidsPage";
import { FeedPage } from "@/pages/FeedPage";
import { ChangePasswordRequiredPage } from "@/pages/ChangePasswordRequiredPage";
import { LoginPage } from "@/pages/LoginPage";
import { SkillsPage } from "@/pages/SkillsPage";
import { TemplatesPage } from "@/pages/TemplatesPage";
import { AiBidsSettingsPage } from "@/pages/settings/AiBidsSettingsPage";
import { AiLogPage } from "@/pages/settings/AiLogPage";
import { AiProjectMatchPage } from "@/pages/settings/AiProjectMatchPage";
import { AiTemplatesPage } from "@/pages/settings/AiTemplatesPage";
import { BidPricePage } from "@/pages/settings/BidPricePage";
import { BudgetPage } from "@/pages/settings/BudgetPage";
import { ClientFiltersPage } from "@/pages/settings/ClientFiltersPage";
import { CountriesPage } from "@/pages/settings/CountriesPage";
import { CurrenciesPage } from "@/pages/settings/CurrenciesPage";
import { FreelancerProfilesPage } from "@/pages/settings/FreelancerProfilesPage";
import { KeywordsPage } from "@/pages/settings/KeywordsPage";
import { LanguagesPage } from "@/pages/settings/LanguagesPage";
import { PeriodPage } from "@/pages/settings/PeriodPage";
import { SealedBidsPage } from "@/pages/settings/SealedBidsPage";
import { SchedulesPage } from "@/pages/settings/SchedulesPage";
import { SkillSetsPage } from "@/pages/settings/SkillSetsPage";
import { TemplateCategoriesPage } from "@/pages/settings/TemplateCategoriesPage";
import { UsersPage } from "@/pages/settings/UsersPage";

function Protected() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <Box minH="100vh" display="grid" placeItems="center" bg="bg.canvas" color="fg">
        <Spinner color="brand.solid" />
      </Box>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  // An administrator chose this password: nothing else works until the person replaces it.
  if (user.mustChangePassword) return <ChangePasswordRequiredPage />;
  return (
    <AccountProvider>
      <TopbarShell />
    </AccountProvider>
  );
}

/** Pages only an administrator can use. The server enforces it too; this keeps everyone else from landing on a page of 403s. */
function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.role === "admin" ? <>{children}</> : <Navigate to="/" replace />;
}

function LegacyRedirect({ from }: { from: string }) {
  const to = legacyRedirects[from] ?? "/";
  return <Navigate to={to} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<Protected />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/projects" element={<FeedPage />} />
        <Route path="/bids" element={<BidsPage />} />

        <Route path="/settings" element={<SettingsLayout />}>
          <Route index element={<Navigate to="skills" replace />} />
          <Route path="skills" element={<SkillsPage />} />
          <Route path="skill-sets" element={<SkillSetsPage />} />
          <Route path="templates" element={<TemplatesPage />} />
          <Route path="template-categories" element={<TemplateCategoriesPage />} />
          <Route path="ai-templates" element={<AiTemplatesPage />} />
          <Route path="ai-bids" element={<AiBidsSettingsPage />} />
          <Route path="ai-project-match" element={<AiProjectMatchPage />} />
          <Route path="countries" element={<CountriesPage />} />
          <Route path="languages" element={<LanguagesPage />} />
          <Route path="currencies" element={<CurrenciesPage />} />
          <Route path="keywords" element={<KeywordsPage />} />
          <Route path="client" element={<ClientFiltersPage />} />
          <Route path="budget" element={<BudgetPage />} />
          <Route path="period" element={<PeriodPage />} />
          <Route path="bid-price" element={<BidPricePage />} />
          <Route path="sealed-bids" element={<SealedBidsPage />} />
          <Route path="autobid" element={<AutobidPage />} />
          <Route path="schedules" element={<SchedulesPage />} />
          <Route path="notifications" element={<ActivityPage />} />
          <Route path="freelancer-profiles" element={<FreelancerProfilesPage />} />
          <Route path="ai-log" element={<AiLogPage />} />
          <Route path="users" element={<RequireAdmin><UsersPage /></RequireAdmin>} />
          <Route path="account" element={<AccountPage />} />
        </Route>

        {/* Legacy flat routes */}
        {Object.keys(legacyRedirects).map((from) => (
          <Route key={from} path={from.slice(1)} element={<LegacyRedirect from={from} />} />
        ))}
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
