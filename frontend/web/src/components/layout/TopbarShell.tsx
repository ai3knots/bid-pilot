import { Box, Button, Flex, HStack, Menu, Portal, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError, newIdempotencyKey } from "@/api/client";
import type { KillSwitchOverview } from "@/api/types";
import { useAuth } from "@/auth/AuthContext";
import { CustomizeBidModal, type CustomizeTarget } from "@/components/projects/CustomizeBidModal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toaster } from "@/components/ui/toaster";
import { EventsProvider, useLiveEvents, type NotificationItem } from "@/events/EventsContext";
import { topNav } from "@/nav";

interface AutobidSettings {
  enabled: boolean;
  delaySeconds: number;
  intervalSeconds: number;
  timeLimitMinutes: number | null;
  bidsLimit: number | null;
}

function formatBudget(n: NotificationItem["project"]): string {
  const { min, max } = n.budget;
  if (min != null && max != null) return `${min}–${max} ${n.currency}`;
  if (min != null) return `${min}+ ${n.currency}`;
  if (max != null) return `≤ ${max} ${n.currency}`;
  return n.currency;
}

function TopbarInner() {
  const { user, logout } = useAuth();
  const { accounts, accountId, setAccountId, setup, account, reload } = useAccount();
  const { soundEnabled, setSoundEnabled, notifications, dismissNotification } = useLiveEvents();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [killSwitch, setKillSwitch] = useState<KillSwitchOverview | null>(null);
  const [killBusy, setKillBusy] = useState(false);
  const [confirmKill, setConfirmKill] = useState<null | { active: boolean }>(null);
  const [busyNotifKey, setBusyNotifKey] = useState<string | null>(null);
  const [customize, setCustomize] = useState<{ accountId: number; target: CustomizeTarget } | null>(null);

  const isAdmin = user?.role === "admin";

  const loadKillSwitch = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const { data } = await api<KillSwitchOverview>("/admin/kill-switch");
      setKillSwitch(data);
    } catch {
      /* ignore if non-admin or offline */
    }
  }, [isAdmin]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    void loadKillSwitch();
  }, [loadKillSwitch]);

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

  const toggleGlobalKillSwitch = async (activate: boolean) => {
    setKillBusy(true);
    try {
      if (activate) {
        await api("/admin/kill-switch", { method: "PUT", json: { reason: "Halted from UI topbar" } });
        toaster.create({ title: "Global kill switch activated — autobidding halted", type: "warning" });
      } else {
        await api("/admin/kill-switch", { method: "DELETE" });
        toaster.create({ title: "Global kill switch cleared", type: "success" });
      }
      setConfirmKill(null);
      await loadKillSwitch();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Kill switch update failed", type: "error" });
    } finally {
      setKillBusy(false);
    }
  };

  const quickBidNotification = async (item: NotificationItem) => {
    setBusyNotifKey(item.key);
    try {
      const { data } = await api<{ bid: { status: string; amount: number }; simulated: boolean }>(
        `/accounts/${item.accountId}/projects/${item.project.id}/bids`,
        {
          method: "POST",
          headers: { "Idempotency-Key": newIdempotencyKey() },
          json: {},
        },
      );
      toaster.create({
        title: `Bid ${data.bid.status}`,
        description: data.simulated ? `Simulated · ${data.bid.amount} ${item.project.currency}` : `${data.bid.amount} ${item.project.currency}`,
        type: "success",
      });
      dismissNotification(item.key);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Place bid failed", type: "error" });
    } finally {
      setBusyNotifKey(null);
    }
  };

  const globalHalted = killSwitch?.global.active ?? false;
  const accountHalted = accountId != null && (killSwitch?.accounts.some((a) => a.accountId === accountId && a.active) ?? false);
  const tokenWarning =
    account?.token?.expired
      ? "Freelancer token has expired. Replace it on Account & Security before bidding."
      : account?.token?.expiringSoon
        ? `Freelancer token expires soon${account.token.daysLeft != null ? ` (${account.token.daysLeft} day${account.token.daysLeft === 1 ? "" : "s"} left)` : ""}. Replace it early to avoid interruption.`
        : account?.status === "restricted"
          ? `Account is restricted${account.pausedReason ? `: ${account.pausedReason}` : "."}`
          : null;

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

          <HStack gap={2.5} flexWrap="wrap">
            {setup && (
              <Text fontSize="xs" fontWeight="600" color={setup.ready ? "green.700" : "orange.700"}>
                Setup {setup.ready ? "ready" : "incomplete"}
              </Text>
            )}
            <Text fontSize="xs" color="fg.muted" data-testid="autobid-chip">
              Autobid {account?.autobidEnabled ? "on" : "off"}
              {account?.executionMode ? ` · ${account.executionMode}` : ""}
            </Text>

            <Button
              size="xs"
              variant="outline"
              aria-label="Notification sound"
              title="Toggle new-project sound alert"
              onClick={() => setSoundEnabled(!soundEnabled)}
            >
              Sound: {soundEnabled ? "On" : "Off"}
            </Button>

            {isAdmin && (
              <Button
                size="xs"
                variant={globalHalted || accountHalted ? "solid" : "outline"}
                colorPalette={globalHalted || accountHalted ? "red" : "gray"}
                onClick={() => setConfirmKill({ active: !globalHalted })}
              >
                {globalHalted ? "Kill switch ON" : accountHalted ? "Account halted" : "Kill switch"}
              </Button>
            )}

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

      {(tokenWarning || globalHalted || accountHalted) && (
        <Box bg="red.50" borderBottomWidth="1px" borderColor="red.200" px={{ base: 3, md: 5 }} py={2}>
          <HStack justify="space-between" maxW="1400px" mx="auto" flexWrap="wrap" gap={2}>
            <Text fontSize="sm" color="red.800" fontWeight="600">
              {globalHalted
                ? `Global kill switch is active${killSwitch?.global.reason ? `: ${killSwitch.global.reason}` : ""}. Automatic bidding is paused.`
                : accountHalted
                  ? "Autobidding kill switch is active for this account."
                  : tokenWarning}
            </Text>
            <Button asChild size="xs" variant="outline" colorPalette="red">
              <Link to="/settings/account">Review Account & Security</Link>
            </Button>
          </HStack>
        </Box>
      )}

      {notifications.length > 0 && (
        <aside className="bp-notif-stack" aria-label="New project notifications">
          {notifications.map((n) => (
            <div key={n.key} className="bp-notif-card" data-testid="sse-project-notification">
              <div className="bp-notif-card__head">
                <div>
                  <Text fontSize="xs" fontWeight="700" color="teal.700">
                    New matching project · {n.project.type} · {formatBudget(n.project)}
                  </Text>
                  <div className="bp-notif-card__title">
                    {n.project.link ? (
                      <a href={n.project.link} target="_blank" rel="noreferrer">
                        {n.project.title}
                      </a>
                    ) : (
                      n.project.title
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={() => dismissNotification(n.key)}
                  style={{ border: 0, background: "transparent", cursor: "pointer", fontSize: "1.1rem", lineHeight: 1 }}
                >
                  ×
                </button>
              </div>
              {n.project.description && <p className="bp-notif-card__desc">{n.project.description}</p>}
              {n.project.skills.length > 0 && (
                <Text fontSize="xs" color="fg.muted" mb={2}>
                  {n.project.skills.slice(0, 5).map((s) => s.name).join(", ")}
                </Text>
              )}
              <HStack gap={2}>
                <Button
                  size="xs"
                  colorPalette="green"
                  loading={busyNotifKey === n.key}
                  onClick={() => void quickBidNotification(n)}
                >
                  Place Bid
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setCustomize({
                      accountId: n.accountId,
                      target: {
                        projectId: n.project.id,
                        title: n.project.title,
                        currency: n.project.currency,
                        type: n.project.type,
                        skills: n.project.skills,
                      },
                    });
                    dismissNotification(n.key);
                  }}
                >
                  Customize
                </Button>
              </HStack>
            </div>
          ))}
        </aside>
      )}

      <Box as="main" flex="1" p={{ base: 3, md: 5 }} maxW="1400px" w="full" mx="auto">
        <Outlet />
      </Box>

      {customize && (
        <CustomizeBidModal accountId={customize.accountId} target={customize.target} onClose={() => setCustomize(null)} />
      )}

      <ConfirmDialog
        open={confirmKill != null}
        title={confirmKill?.active ? "Activate global kill switch?" : "Clear global kill switch?"}
        description={
          confirmKill?.active
            ? "All automatic bidding stops immediately across every account. Manual bids remain allowed."
            : "Automatic bidding may resume for accounts that have autobidding enabled."
        }
        confirmLabel={confirmKill?.active ? "Activate kill switch" : "Clear kill switch"}
        tone={confirmKill?.active ? "danger" : "primary"}
        loading={killBusy}
        onCancel={() => setConfirmKill(null)}
        onConfirm={() => confirmKill && void toggleGlobalKillSwitch(confirmKill.active)}
      />
    </Flex>
  );
}

export function TopbarShell() {
  const { accountId } = useAccount();
  return (
    <EventsProvider accountId={accountId}>
      <TopbarInner />
    </EventsProvider>
  );
}
