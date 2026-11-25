import { Box, Spinner } from "@chakra-ui/react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AccountProvider } from "@/account/AccountContext";
import { useAuth } from "@/auth/AuthContext";
import { AppShell } from "@/components/layout/AppShell";
import { AccountPage } from "@/pages/AccountPage";
import { ActivityPage } from "@/pages/ActivityPage";
import { AutobidPage } from "@/pages/AutobidPage";
import { BidsPage } from "@/pages/BidsPage";
import { FeedPage } from "@/pages/FeedPage";
import { FiltersPage } from "@/pages/FiltersPage";
import { LoginPage } from "@/pages/LoginPage";
import { PricingPage } from "@/pages/PricingPage";
import { SkillsPage } from "@/pages/SkillsPage";
import { TemplatesPage } from "@/pages/TemplatesPage";

function Protected() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <Box minH="100vh" display="grid" placeItems="center">
        <Spinner />
      </Box>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return (
    <AccountProvider>
      <AppShell />
    </AccountProvider>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<Protected />}>
        <Route path="/" element={<FeedPage />} />
        <Route path="/bids" element={<BidsPage />} />
        <Route path="/skills" element={<SkillsPage />} />
        <Route path="/templates" element={<TemplatesPage />} />
        <Route path="/filters" element={<FiltersPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/autobid" element={<AutobidPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/account" element={<AccountPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
