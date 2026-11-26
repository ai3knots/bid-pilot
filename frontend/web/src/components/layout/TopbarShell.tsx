import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  CloseButton,
  Drawer,
  Flex,
  HStack,
  IconButton,
  Link as ChakraLink,
  Menu,
  Portal,
  Separator,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuChevronDown, LuMenu, LuShieldAlert, LuVolume2, LuVolumeX } from "react-icons/lu";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError, newIdempotencyKey } from "@/api/client";
import type { KillSwitchOverview, PollerStatus } from "@/api/types";
import { useAuth } from "@/auth/AuthContext";
import { CustomizeBidModal, type CustomizeTarget } from "@/components/projects/CustomizeBidModal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AppNativeSelect } from "@/components/ui/native-select";
import { toaster } from "@/components/ui/toaster";
import { EventsProvider, useLiveEvents, type NotificationItem } from "@/events/EventsContext";
import { settingsGroupsFor, topNav } from "@/nav";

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
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [killSwitch, setKillSwitch] = useState<KillSwitchOverview | null>(null);
  const [pollerRejected, setPollerRejected] = useState(false);
  const [killBusy, setKillBusy] = useState(false);
  const [confirmKill, setConfirmKill] = useState<null | { active: boolean }>(null);
  const [busyNotifKey, setBusyNotifKey] = useState<string | null>(null);
  const [customize, setCustomize] = useState<{ accountId: number; target: CustomizeTarget } | null>(null);

  const isAdmin = user?.role === "admin";
  const settingsGroups = settingsGroupsFor(isAdmin);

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

  // Only an administrator is told the shared poller's token was refused: it stops project detection for everyone.
  useEffect(() => {
    if (!isAdmin) return;
    const check = () =>
      api<PollerStatus>("/admin/poller")
        .then((r) => setPollerRejected(r.data.rejected))
        .catch(() => undefined);
    void check();
    const timer = window.setInterval(() => void check(), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [isAdmin]);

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
      <Box
        as="header"
        bg="bg.panel"
        borderBottomWidth="1px"
        borderColor="border"
        shadow="2xs"
        position="sticky"
        top={0}
        zIndex={20}
      >
        <HStack px={{ base: 4, md: 6 }} py={3} justify="space-between" gap={3} maxW="1400px" mx="auto" w="full" flexWrap="wrap">
          <HStack gap={{ base: 2.5, md: 5 }} minW="0">
            <IconButton
              display={{ base: "inline-flex", md: "none" }}
              size="sm"
              variant="ghost"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
            >
              <LuMenu size={18} />
            </IconButton>

            <ChakraLink asChild textDecoration="none" _hover={{ textDecoration: "none" }}>
              <Link to="/">
                <HStack gap={2}>
                  <Box
                    w={2.5}
                    h={2.5}
                    rounded="full"
                    bg="brand.solid"
                    flexShrink={0}
                  />
                  <Text fontSize="lg" fontWeight="bold" letterSpacing="-0.02em" color="fg">
                    BidPilot
                  </Text>
                </HStack>
              </Link>
            </ChakraLink>

            <HStack as="nav" aria-label="Primary" gap={1} display={{ base: "none", md: "flex" }}>
              {topNav.map((l) => (
                <ChakraLink key={l.to} asChild textDecoration="none" _hover={{ textDecoration: "none" }}>
                  <NavLink to={l.to} end={"end" in l ? l.end : false}>
                    {({ isActive }) => (
                      <Box
                        px={3}
                        py={1.5}
                        rounded="md"
                        fontSize="sm"
                        fontWeight={isActive ? "semibold" : "medium"}
                        bg={isActive ? "brand.subtle" : "transparent"}
                        color={isActive ? "brand.fg" : "fg.muted"}
                        _hover={{
                          bg: isActive ? "brand.subtle" : "bg.muted",
                          color: isActive ? "brand.fg" : "fg",
                        }}
                        transition="background 0.12s ease, color 0.12s ease"
                      >
                        {l.label}
                      </Box>
                    )}
                  </NavLink>
                </ChakraLink>
              ))}
            </HStack>
          </HStack>

          <HStack gap={2.5} flexWrap="wrap" justify="flex-end" align="center">
            {setup ? (
              <Badge
                display={{ base: "none", lg: "inline-flex" }}
                size="md"
                variant="subtle"
                colorPalette={setup.ready ? "green" : "orange"}
              >
                Setup {setup.ready ? "ready" : "incomplete"}
              </Badge>
            ) : null}

            <Badge
              data-testid="autobid-chip"
              size="md"
              variant="subtle"
              colorPalette={account?.autobidEnabled ? "brand" : "gray"}
            >
              Autobid {account?.autobidEnabled ? "on" : "off"}
              {account?.executionMode ? ` · ${account.executionMode}` : ""}
            </Badge>

            <Button
              size="sm"
              variant="outline"
              aria-label="Notification sound"
              title="Toggle new-project sound alert"
              onClick={() => setSoundEnabled(!soundEnabled)}
            >
              {soundEnabled ? <LuVolume2 size={15} /> : <LuVolumeX size={15} />}
              <Text display={{ base: "none", sm: "inline" }}>
                Sound: {soundEnabled ? "On" : "Off"}
              </Text>
            </Button>

            {isAdmin ? (
              <Button
                size="sm"
                variant={globalHalted || accountHalted ? "solid" : "outline"}
                colorPalette={globalHalted || accountHalted ? "red" : "gray"}
                onClick={() => setConfirmKill({ active: !globalHalted })}
              >
                <LuShieldAlert size={15} />
                {globalHalted ? "Kill switch ON" : accountHalted ? "Account halted" : "Kill switch"}
              </Button>
            ) : null}

            <AppNativeSelect
              aria-label="Account switcher"
              size="sm"
              w={{ base: "135px", sm: "175px" }}
              value={accountId ?? ""}
              onChange={(e) => setAccountId(Number(e.target.value))}
            >
              {accounts.length === 0 ? <option value="">No accounts</option> : null}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </AppNativeSelect>

            <Menu.Root open={menuOpen} onOpenChange={(d) => setMenuOpen(d.open)}>
              <Menu.Trigger asChild>
                <Button size="sm" variant="outline" colorPalette="gray" aria-label="Account menu">
                  <Text maxW={{ base: "90px", sm: "160px" }} truncate>
                    {user?.email ?? "Account"}
                  </Text>
                  <LuChevronDown size={14} />
                </Button>
              </Menu.Trigger>
              <Portal>
                <Menu.Positioner>
                  <Menu.Content minW="240px">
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

      <Drawer.Root
        open={mobileNavOpen}
        placement="start"
        onOpenChange={(d) => setMobileNavOpen(d.open)}
      >
        <Portal>
          <Drawer.Backdrop />
          <Drawer.Positioner>
            <Drawer.Content maxW="300px" overscrollBehavior="contain">
              <Drawer.Header borderBottomWidth="1px" borderColor="border.muted">
                <Drawer.Title fontSize="md" fontWeight="bold">
                  BidPilot Navigation
                </Drawer.Title>
                <Drawer.CloseTrigger asChild>
                  <CloseButton size="sm" aria-label="Close navigation menu" />
                </Drawer.CloseTrigger>
              </Drawer.Header>
              <Drawer.Body py={4}>
                <Stack gap={4}>
                  <Stack gap={1}>
                    <Text fontSize="xs" fontWeight="semibold" textTransform="uppercase" letterSpacing="0.05em" color="fg.muted" px={3}>
                      Workspace
                    </Text>
                    {topNav.map((l) => (
                      <ChakraLink key={l.to} asChild textDecoration="none" _hover={{ textDecoration: "none" }}>
                        <NavLink
                          to={l.to}
                          end={"end" in l ? l.end : false}
                          onClick={() => setMobileNavOpen(false)}
                        >
                          {({ isActive }) => (
                            <Box
                              w="full"
                              px={3}
                              py={2}
                              rounded="md"
                              fontSize="sm"
                              fontWeight={isActive ? "semibold" : "medium"}
                              bg={isActive ? "brand.subtle" : "transparent"}
                              color={isActive ? "brand.fg" : "fg"}
                            >
                              {l.label}
                            </Box>
                          )}
                        </NavLink>
                      </ChakraLink>
                    ))}
                  </Stack>
                  <Separator />
                  {settingsGroups.map((group, idx) => (
                    <Stack key={group.title ?? `mobile-group-${idx}`} gap={1}>
                      {group.title ? (
                        <Text fontSize="xs" fontWeight="semibold" textTransform="uppercase" letterSpacing="0.05em" color="fg.muted" px={3}>
                          {group.title}
                        </Text>
                      ) : null}
                      {group.items.map((item) => (
                        <ChakraLink key={item.to} asChild textDecoration="none" _hover={{ textDecoration: "none" }}>
                          <NavLink
                            to={item.to}
                            onClick={() => setMobileNavOpen(false)}
                          >
                            {({ isActive }) => (
                              <Box
                                w="full"
                                px={3}
                                py={2}
                                rounded="md"
                                fontSize="sm"
                                fontWeight={isActive ? "semibold" : "medium"}
                                bg={isActive ? "brand.subtle" : "transparent"}
                                color={isActive ? "brand.fg" : "fg.muted"}
                              >
                                {item.label}
                              </Box>
                            )}
                          </NavLink>
                        </ChakraLink>
                      ))}
                    </Stack>
                  ))}
                </Stack>
              </Drawer.Body>
            </Drawer.Content>
          </Drawer.Positioner>
        </Portal>
      </Drawer.Root>

      {(tokenWarning || globalHalted || accountHalted || pollerRejected) ? (
        <Box px={{ base: 4, md: 6 }} pt={4} maxW="1400px" w="full" mx="auto">
          <Alert.Root status="error" variant="subtle" rounded="md" borderWidth="1px" borderColor="red.200">
            <Alert.Indicator />
            <Alert.Content>
              <HStack justify="space-between" flexWrap="wrap" gap={2} w="full">
                <Alert.Description fontSize="sm" fontWeight="medium">
                  {pollerRejected && !globalHalted
                    ? "Freelancer refused the system token, so the shared poller has stopped and no new projects are detected for anyone."
                    : globalHalted
                    ? `Global kill switch is active${killSwitch?.global.reason ? `: ${killSwitch.global.reason}` : ""}. Automatic bidding is paused.`
                    : accountHalted
                      ? "Autobidding kill switch is active for this account."
                      : tokenWarning}
                </Alert.Description>
                <Button asChild size="xs" variant="outline" colorPalette="red">
                  <Link to="/settings/account">Review Account & Security</Link>
                </Button>
              </HStack>
            </Alert.Content>
          </Alert.Root>
        </Box>
      ) : null}

      {notifications.length > 0 ? (
        <Box
          as="aside"
          aria-label="New project notifications"
          position="fixed"
          top="76px"
          right={{ base: 4, md: 6 }}
          zIndex={1500}
          w={{ base: "calc(100vw - 32px)", sm: "370px" }}
          maxW="370px"
        >
          <Stack gap={2.5}>
            {notifications.map((n) => (
              <Card.Root
                key={n.key}
                data-testid="sse-project-notification"
                bg="bg.panel"
                borderColor="brand.300"
                borderWidth="1px"
                shadow="md"
                rounded="md"
              >
                <Card.Body p={4}>
                  <Stack gap={2}>
                    <HStack justify="space-between" align="start" gap={2}>
                      <Stack gap={0.5} minW="0">
                        <Text fontSize="xs" fontWeight="semibold" color="brand.fg">
                          New matching project · {n.project.type} · {formatBudget(n.project)}
                        </Text>
                        <Text fontSize="sm" fontWeight="semibold" color="fg" lineClamp={2}>
                          {n.project.link ? (
                            <ChakraLink
                              href={n.project.link}
                              target="_blank"
                              rel="noreferrer"
                              color="fg"
                              _hover={{ color: "brand.fg", textDecoration: "underline" }}
                            >
                              {n.project.title}
                            </ChakraLink>
                          ) : (
                            n.project.title
                          )}
                        </Text>
                      </Stack>
                      <CloseButton
                        size="xs"
                        aria-label="Dismiss notification"
                        onClick={() => dismissNotification(n.key)}
                      />
                    </HStack>
                    {n.project.description ? (
                      <Text fontSize="xs" color="fg.muted" lineClamp={2}>
                        {n.project.description}
                      </Text>
                    ) : null}
                    {n.project.skills.length > 0 ? (
                      <Text fontSize="xs" color="fg.subtle" truncate>
                        {n.project.skills.slice(0, 5).map((s) => s.name).join(", ")}
                      </Text>
                    ) : null}
                    <HStack gap={2} pt={1}>
                      <Button
                        size="xs"
                        colorPalette="brand"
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
                  </Stack>
                </Card.Body>
              </Card.Root>
            ))}
          </Stack>
        </Box>
      ) : null}

      <Box as="main" flex="1" px={{ base: 4, md: 6 }} py={{ base: 4, md: 6 }} maxW="1400px" w="full" mx="auto">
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
