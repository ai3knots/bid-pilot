import { Box, Button, Flex, HStack, Menu, Portal, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { useAuth } from "@/auth/AuthContext";
import { toaster } from "@/components/ui/toaster";
import { topNav } from "@/nav";

interface AutobidSettings {
  enabled: boolean;
  delaySeconds: number;
  intervalSeconds: number;
  timeLimitMinutes: number | null;
  bidsLimit: number | null;
}

export function TopbarShell() {
  const { user, logout } = useAuth();
  const { accounts, accountId, setAccountId, setup, account, reload } = useAccount();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    void reload();
  }, [reload]);

  const toggleAutobid = async (enabled: boolean) => {
    if (accountId == null) return;
    try {
      const current = await api<AutobidSettings>(`/accounts/${accountId}/autobid`);
      if (enabled) {
        await api(`/accounts/${accountId}`, { method: "PATCH", json: { executionMode: "auto", status: "active" } });
      }
      await api(`/accounts/${accountId}/autobid`, {
        method: "PUT",
        json: {
          enabled,
          delaySeconds: current.data.delaySeconds,
          intervalSeconds: current.data.intervalSeconds,
          timeLimitMinutes: current.data.timeLimitMinutes,
          bidsLimit: current.data.bidsLimit,
        },
      });
      toaster.create({ title: enabled ? "Autobidding on" : "Autobidding off", type: "success" });
      await reload();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not update autobid", type: "error" });
    }
  };

  return (
    <Flex direction="column" minH="100vh" bg="bg.canvas" color="fg">
      <Box as="header" bg="bg.panel" borderBottomWidth="1px" borderColor="border" className="bp-topbar" position="sticky" top={0} zIndex={20}>
        <HStack px={{ base: 3, md: 5 }} py={2.5} justify="space-between" gap={3} flexWrap="wrap">
          <HStack gap={4} flexWrap="wrap">
            <Link to="/" className="bp-brand">
              BidPilot
            </Link>
            <HStack as="nav" aria-label="Primary" gap={1} flexWrap="wrap">
              {topNav.map((l) => (
                <NavLink
                  key={l.to}
                  to={l.to}
                  end={"end" in l ? l.end : false}
                  className={({ isActive }) => (isActive ? "bp-top-link bp-top-link--active" : "bp-top-link")}
                >
                  {l.label}
                </NavLink>
              ))}
            </HStack>
          </HStack>

          <HStack gap={3} flexWrap="wrap">
            {setup && (
              <Text fontSize="xs" fontWeight="600" color={setup.ready ? "green.700" : "orange.700"}>
                Setup {setup.ready ? "ready" : "incomplete"}
              </Text>
            )}
            <Text fontSize="xs" color="fg.muted" data-testid="autobid-chip">
              Autobid {account?.autobidEnabled ? "on" : "off"}
              {account?.executionMode ? ` · ${account.executionMode}` : ""}
            </Text>

            <select
              aria-label="Account switcher"
              className="rounded-md border px-2 py-1.5 text-sm font-medium"
              value={accountId ?? ""}
              onChange={(e) => setAccountId(Number(e.target.value))}
            >
              {accounts.length === 0 && <option value="">No accounts</option>}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>

            <Menu.Root open={menuOpen} onOpenChange={(d) => setMenuOpen(d.open)}>
              <Menu.Trigger asChild>
                <Button size="sm" variant="outline" colorPalette="gray" aria-label="Account menu">
                  {user?.email ?? "Account"} ▾
                </Button>
              </Menu.Trigger>
              <Portal>
                <Menu.Positioner>
                  <Menu.Content minW="260px">
                    <Menu.Item value="autobid-on" onClick={() => void toggleAutobid(true)}>
                      Turn on Autobidding
                    </Menu.Item>
                    <Menu.Item value="autobid-off" onClick={() => void toggleAutobid(false)}>
                      Turn off Autobidding
                    </Menu.Item>
                    <Menu.Item value="autobid-settings" onClick={() => navigate("/settings/autobid")}>
                      Autobidding Settings
                    </Menu.Item>
                    <Menu.Item value="schedules" onClick={() => navigate("/settings/schedules")}>
                      Scheduled Autobidding
                    </Menu.Item>
                    <Menu.Separator />
                    <Menu.Item value="skills" onClick={() => navigate("/settings/skills")}>
                      Skills
                    </Menu.Item>
                    <Menu.Item value="ai-tpl" onClick={() => navigate("/settings/ai-templates")}>
                      AI Templates
                    </Menu.Item>
                    <Menu.Item value="tpl" onClick={() => navigate("/settings/templates")}>
                      Templates
                    </Menu.Item>
                    <Menu.Item value="notif" onClick={() => navigate("/settings/notifications")}>
                      Notifications
                    </Menu.Item>
                    <Menu.Item value="more" onClick={() => navigate("/settings/skills")}>
                      More Settings
                    </Menu.Item>
                    <Menu.Separator />
                    <Menu.Item value="account" onClick={() => navigate("/settings/account")}>
                      Account & Security
                    </Menu.Item>
                    <Menu.Item
                      value="logout"
                      onClick={() => {
                        void logout();
                        navigate("/login");
                      }}
                    >
                      Log out
                    </Menu.Item>
                  </Menu.Content>
                </Menu.Positioner>
              </Portal>
            </Menu.Root>
          </HStack>
        </HStack>
      </Box>

      <Box as="main" flex="1" p={{ base: 3, md: 5 }} maxW="1400px" w="full" mx="auto">
        <Outlet />
      </Box>
    </Flex>
  );
}
