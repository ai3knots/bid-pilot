import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  HStack,
  Input,
  Separator,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuKeyRound, LuPlus, LuRadar, LuShieldAlert, LuShieldCheck, LuUserPlus } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { KillSwitchOverview, PollerStatus } from "@/api/types";
import { useAuth } from "@/auth/AuthContext";
import { PageHeader } from "@/components/layout/PageHeader";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { toaster } from "@/components/ui/toaster";

export function AccountPage() {
  const { user, refresh } = useAuth();
  const { accounts, accountId, account, setAccountId, reload } = useAccount();
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwdBusy, setPwdBusy] = useState(false);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; recoveryCodes: string[] } | null>(null);
  const [code, setCode] = useState("");
  const [tfaBusy, setTfaBusy] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [connectToken, setConnectToken] = useState("");
  const [connectLabel, setConnectLabel] = useState("");
  const [replaceToken, setReplaceToken] = useState("");
  const [labelEdit, setLabelEdit] = useState("");
  const [showConnect, setShowConnect] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [killOverview, setKillOverview] = useState<KillSwitchOverview | null>(null);
  const [poller, setPoller] = useState<PollerStatus | null>(null);
  const [killReason, setKillReason] = useState("Operator pause");
  const [confirm, setConfirm] = useState<null | { kind: "pause" | "replace" | "disable2fa"; title: string; description: string }>(null);

  const loadKill = useCallback(async () => {
    if (user?.role !== "admin") return;
    try {
      const { data } = await api<KillSwitchOverview>("/admin/kill-switch");
      setKillOverview(data);
    } catch {
      /* ignore */
    }
  }, [user?.role]);

  useEffect(() => {
    void loadKill();
  }, [loadKill]);

  useEffect(() => {
    if (user?.role !== "admin") return;
    api<PollerStatus>("/admin/poller")
      .then((r) => setPoller(r.data))
      .catch(() => setPoller(null));
  }, [user?.role]);

  const setKill = async (active: boolean, targetAccountId?: number) => {
    setBusy(true);
    try {
      if (active) {
        await api("/admin/kill-switch", {
          method: "PUT",
          json: { reason: killReason.trim() || "Operator pause", ...(targetAccountId != null ? { accountId: targetAccountId } : {}) },
        });
        toaster.create({ title: targetAccountId != null ? "Account kill switch activated" : "Global kill switch activated", type: "warning" });
      } else {
        const qs = targetAccountId != null ? `?accountId=${targetAccountId}` : "";
        await api(`/admin/kill-switch${qs}`, { method: "DELETE" });
        toaster.create({ title: targetAccountId != null ? "Account kill switch cleared" : "Global kill switch cleared", type: "success" });
      }
      await loadKill();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Kill switch failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async () => {
    if (!oldPassword || newPassword.length < 12) {
      toaster.create({ title: "Enter current password and a new password (12+ chars)", type: "warning" });
      return;
    }
    setPwdBusy(true);
    try {
      await api("/auth/change-password", { method: "POST", json: { oldPassword, newPassword } });
      toaster.create({ title: "Password changed", type: "success" });
      setOldPassword("");
      setNewPassword("");
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    } finally {
      setPwdBusy(false);
    }
  };

  const begin2fa = async () => {
    setTfaBusy(true);
    try {
      const { data } = await api<{ secret: string; otpauthUrl: string; recoveryCodes: string[] }>("/auth/2fa/setup", { method: "POST", json: {} });
      setSetup(data);
      toaster.create({ title: "Scan the secret, then enter a code to enable", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    } finally {
      setTfaBusy(false);
    }
  };

  const enable2fa = async () => {
    if (!code.trim()) {
      toaster.create({ title: "Enter the authenticator code", type: "warning" });
      return;
    }
    setTfaBusy(true);
    try {
      await api("/auth/2fa/enable", { method: "POST", json: { code: code.trim() } });
      toaster.create({ title: "Two-factor enabled — store your recovery codes safely", type: "success" });
      setCode("");
      await refresh();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    } finally {
      setTfaBusy(false);
    }
  };

  const disable2fa = async () => {
    setTfaBusy(true);
    try {
      await api("/auth/2fa/disable", { method: "POST", json: { password: disablePassword, code: disableCode } });
      toaster.create({ title: "Two-factor disabled", type: "success" });
      setDisablePassword("");
      setDisableCode("");
      setConfirm(null);
      await refresh();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    } finally {
      setTfaBusy(false);
    }
  };

  const connect = async () => {
    if (connectToken.trim().length < 8) {
      toaster.create({ title: "Paste a Freelancer personal token", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      const { data } = await api<{ id: number; label: string }>("/accounts", {
        method: "POST",
        json: { token: connectToken.trim(), ...(connectLabel.trim() ? { label: connectLabel.trim() } : {}) },
      });
      toaster.create({ title: `Connected ${data.label}`, type: "success" });
      setConnectToken("");
      setConnectLabel("");
      setShowConnect(false);
      await reload();
      setAccountId(data.id);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Connect failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const replace = async () => {
    if (accountId == null || replaceToken.trim().length < 8) {
      toaster.create({ title: "Paste a new Freelancer token", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/token`, { method: "PUT", json: { token: replaceToken.trim() } });
      toaster.create({ title: "Token replaced", type: "success" });
      setReplaceToken("");
      setConfirm(null);
      setShowReplace(false);
      await reload();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Replace failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const patchAccount = async (body: Record<string, unknown>) => {
    if (accountId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}`, { method: "PATCH", json: body });
      toaster.create({ title: "Account updated", type: "success" });
      setConfirm(null);
      await reload();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Update failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const saveLabel = async () => {
    if (!labelEdit.trim()) {
      toaster.create({ title: "Enter a label", type: "warning" });
      return;
    }
    await patchAccount({ label: labelEdit.trim() });
    setLabelEdit("");
  };

  return (
    <Stack gap={5}>
      <PageHeader
        title="Account & Security"
        actions={
          <HStack gap={2} flexWrap="wrap">
            <Badge size="sm" variant="subtle" colorPalette="brand">
              {user?.email} ({user?.role})
            </Badge>
            <Badge size="sm" variant="subtle" colorPalette={user?.twoFactorEnabled ? "green" : "gray"}>
              2FA {user?.twoFactorEnabled ? "on" : "off"}
            </Badge>
          </HStack>
        }
      />

      <SimpleGrid columns={{ base: 1, xl: 2 }} gap={4} alignItems="start">
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
              <Card.Title fontSize="sm" fontWeight="semibold">
                Freelancer accounts
              </Card.Title>
              {!showConnect && user?.role === "admin" ? (
                <Button size="xs" colorPalette="brand" onClick={() => setShowConnect(true)}>
                  <LuPlus size={13} />
                  Add Account
                </Button>
              ) : null}
            </HStack>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={4}>
              {accounts.length === 0 ? (
                <Text fontSize="sm" color="fg.muted">
                  {user?.role === "admin" ? "No Freelancer accounts connected yet." : "No Freelancer account is connected to your login yet. Ask an administrator to connect one."}
                </Text>
              ) : (
                <Stack gap={2}>
                  {accounts.map((a) => {
                    const selected = a.id === accountId;
                    return (
                      <HStack
                        key={a.id}
                        justify="space-between"
                        flexWrap="wrap"
                        gap={2}
                        px={3}
                        py={2.5}
                        rounded="md"
                        borderWidth="1px"
                        borderColor={selected ? "brand.300" : "border.muted"}
                        bg={selected ? "brand.subtle" : "bg.panel"}
                      >
                        <Stack gap={1} minW="0" flex="1">
                          <HStack gap={2} flexWrap="wrap">
                            <Text fontSize="sm" fontWeight="semibold" color="fg">
                              {a.label}
                            </Text>
                            <Badge size="xs" variant="subtle" colorPalette={a.status === "active" ? "green" : "orange"}>
                              {a.status}
                            </Badge>
                            {a.freelancerUserId != null ? (
                              <Badge size="xs" variant="outline" className="tabular-nums">
                                FLN #{a.freelancerUserId}
                              </Badge>
                            ) : null}
                            {a.autobidEnabled ? (
                              <Badge size="xs" variant="solid" colorPalette="brand">
                                autobid on
                              </Badge>
                            ) : null}
                          </HStack>
                          <Text fontSize="xs" color="fg.muted">
                            {a.token?.expired
                              ? "Token expired"
                              : a.token?.expiringSoon
                                ? `Token expiring soon${a.token.daysLeft != null ? ` (${a.token.daysLeft}d left)` : ""}`
                                : a.token?.daysLeft != null
                                  ? `${a.token.daysLeft}d token left`
                                  : "Token active"}
                          </Text>
                        </Stack>
                        <Button
                          size="xs"
                          variant={selected ? "solid" : "outline"}
                          colorPalette="brand"
                          onClick={() => setAccountId(a.id)}
                          disabled={selected}
                        >
                          {selected ? "Selected" : "Select"}
                        </Button>
                      </HStack>
                    );
                  })}
                </Stack>
              )}

              {account ? (
                <Stack gap={3} pt={2} borderTopWidth="1px" borderColor="border.muted">
                  <HStack flexWrap="wrap" gap={2}>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busy}
                      onClick={() =>
                        account.status === "active"
                          ? setConfirm({
                            kind: "pause",
                            title: "Pause this account?",
                            description: "Matching and autobidding stop until you activate it again.",
                          })
                          : void patchAccount({ status: "active" })
                      }
                    >
                      {account.status === "active" ? "Pause account" : "Activate account"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busy}
                      onClick={() =>
                        void patchAccount({ executionMode: account.executionMode === "auto" ? "assisted" : "auto" })
                      }
                    >
                      Mode: {account.executionMode === "auto" ? "auto → assisted" : "assisted → auto"}
                    </Button>
                    {!showReplace ? (
                      <Button size="sm" variant="outline" onClick={() => setShowReplace(true)}>
                        Replace token
                      </Button>
                    ) : null}
                  </HStack>
                  <HStack gap={2} align="flex-end">
                    <Field label="Rename selected account" flex="1">
                      <Input
                        size="sm"
                        value={labelEdit}
                        onChange={(e) => setLabelEdit(e.target.value)}
                        placeholder={account.label}
                        aria-label="Account label"
                        bg="bg.panel"
                      />
                    </Field>
                    <Button size="sm" variant="outline" loading={busy} onClick={() => void saveLabel()}>
                      Save label
                    </Button>
                  </HStack>
                </Stack>
              ) : null}

              {showConnect ? (
                <>
                  <Separator />
                  <Stack gap={3}>
                    <Text fontSize="sm" fontWeight="semibold">
                      Connect new Freelancer account
                    </Text>
                    <Field label="Account label (optional)">
                      <Input
                        size="sm"
                        value={connectLabel}
                        onChange={(e) => setConnectLabel(e.target.value)}
                        placeholder="Main profile"
                        aria-label="Connect account label"
                        bg="bg.panel"
                      />
                    </Field>
                    <Field label="Freelancer personal token">
                      <PasswordInput
                        size="sm"
                        value={connectToken}
                        onChange={(e) => setConnectToken(e.target.value)}
                        aria-label="Freelancer connect token"
                        bg="bg.panel"
                      />
                    </Field>
                    <HStack gap={2}>
                      <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void connect()}>
                        <LuUserPlus size={14} />
                        Connect Freelancer account
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setShowConnect(false);
                          setConnectToken("");
                          setConnectLabel("");
                        }}
                      >
                        Cancel
                      </Button>
                    </HStack>
                  </Stack>
                </>
              ) : null}

              {accountId != null && showReplace ? (
                <>
                  <Separator />
                  <Stack gap={3}>
                    <Text fontSize="sm" fontWeight="semibold">
                      Replace token for selected account
                    </Text>
                    <Field label="New Freelancer token">
                      <PasswordInput
                        size="sm"
                        value={replaceToken}
                        onChange={(e) => setReplaceToken(e.target.value)}
                        aria-label="Freelancer replace token"
                        bg="bg.panel"
                      />
                    </Field>
                    <HStack gap={2}>
                      <Button
                        size="sm"
                        colorPalette="brand"
                        loading={busy}
                        onClick={() =>
                          setConfirm({
                            kind: "replace",
                            title: "Replace Freelancer token?",
                            description: "The current token will be revoked for this account. Keep the new token ready.",
                          })
                        }
                      >
                        Replace token
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setShowReplace(false);
                          setReplaceToken("");
                        }}
                      >
                        Cancel
                      </Button>
                    </HStack>
                  </Stack>
                </>
              ) : null}
            </Stack>
          </Card.Body>
        </Card.Root>

        <Stack gap={4}>
          {user?.role === "admin" && killOverview ? (
            <Card.Root variant="outline" bg="bg.panel" borderColor={killOverview.global.active ? "red.300" : "border"} shadow="xs">
              <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
                <HStack gap={2}>
                  <LuShieldAlert size={16} />
                  <Card.Title fontSize="sm" fontWeight="semibold">
                    Admin kill switch
                  </Card.Title>
                </HStack>
              </Card.Header>
              <Card.Body p={5}>
                <Stack gap={3}>
                  <Text fontSize="sm" color="fg.muted">
                    Emergency brake for automatic bidding. Manual bids remain allowed.
                  </Text>
                  <Field label="Reason">
                    <Input
                      size="sm"
                      value={killReason}
                      onChange={(e) => setKillReason(e.target.value)}
                      aria-label="Kill switch reason"
                      bg="bg.panel"
                    />
                  </Field>
                  <HStack flexWrap="wrap" gap={2}>
                    <Button
                      size="sm"
                      colorPalette={killOverview.global.active ? "brand" : "red"}
                      variant={killOverview.global.active ? "outline" : "solid"}
                      loading={busy}
                      onClick={() => void setKill(!killOverview.global.active)}
                    >
                      {killOverview.global.active ? "Clear global kill switch" : "Activate global kill switch"}
                    </Button>
                    {accountId != null ? (
                      <Button
                        size="sm"
                        colorPalette="orange"
                        variant="outline"
                        loading={busy}
                        onClick={() => {
                          const active = killOverview.accounts.some((a) => a.accountId === accountId && a.active);
                          void setKill(!active, accountId);
                        }}
                      >
                        {killOverview.accounts.some((a) => a.accountId === accountId && a.active)
                          ? "Clear selected account kill switch"
                          : "Halt selected account"}
                      </Button>
                    ) : null}
                  </HStack>
                </Stack>
              </Card.Body>
            </Card.Root>
          ) : null}

          {user?.role === "admin" && poller ? (
            <Card.Root variant="outline" bg="bg.panel" borderColor={poller.rejected ? "red.300" : "border"} shadow="xs" data-testid="poller-card">
              <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
                <HStack gap={2}>
                  <LuRadar size={16} />
                  <Card.Title fontSize="sm" fontWeight="semibold">
                    Shared poller
                  </Card.Title>
                </HStack>
              </Card.Header>
              <Card.Body p={5}>
                <Stack gap={3}>
                  <HStack gap={2} flexWrap="wrap">
                    <Badge size="sm" variant="subtle" colorPalette={poller.source === "system" ? "brand" : "gray"}>
                      {poller.source === "system" ? "System token" : poller.source === "account" ? "An account's token" : "No poll yet"}
                    </Badge>
                    {poller.lastOutcome ? (
                      <Badge size="sm" variant="subtle" colorPalette={poller.lastOutcome === "error" ? "red" : "green"}>
                        last poll: {poller.lastOutcome}
                      </Badge>
                    ) : null}
                  </HStack>
                  {poller.rejected ? (
                    <Alert.Root status="error" variant="subtle" rounded="md">
                      <Alert.Indicator />
                      <Alert.Description fontSize="sm">
                        Freelancer refused the system token ({poller.lastErrorCode}). Polling is stopped, and it does not borrow anyone&apos;s token. Put a working token in the ingest worker&apos;s environment and
                        restart it.
                      </Alert.Description>
                    </Alert.Root>
                  ) : poller.source === "account" ? (
                    <Text fontSize="sm" color="fg.muted">
                      No system token is set, so the poller uses the first active account&apos;s token and spends its rate budget. Set a system token in the ingest worker&apos;s environment to stop that.
                    </Text>
                  ) : poller.source === "system" ? (
                    <Text fontSize="sm" color="fg.muted">
                      Polling uses the system token, so no connected account&apos;s budget is spent on it.
                    </Text>
                  ) : null}
                  {poller.lastPollAt ? (
                    <Text fontSize="xs" color="fg.muted">
                      Last poll that reached Freelancer: {new Date(poller.lastPollAt).toLocaleString()}
                    </Text>
                  ) : null}
                </Stack>
              </Card.Body>
            </Card.Root>
          ) : null}

          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
              <HStack gap={2}>
                <LuKeyRound size={15} />
                <Card.Title fontSize="sm" fontWeight="semibold">
                  Change password
                </Card.Title>
              </HStack>
            </Card.Header>
            <Card.Body p={5}>
              <Stack gap={3}>
                <Field label="Current password">
                  <PasswordInput size="sm" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} bg="bg.panel" />
                </Field>
                <Field label="New password">
                  <PasswordInput size="sm" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} bg="bg.panel" />
                </Field>
                <Button size="sm" colorPalette="brand" loading={pwdBusy} onClick={() => void changePassword()} w="fit-content">
                  Update password
                </Button>
              </Stack>
            </Card.Body>
          </Card.Root>

          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
              <HStack gap={2}>
                <LuShieldCheck size={15} />
                <Card.Title fontSize="sm" fontWeight="semibold">
                  Two-factor authentication
                </Card.Title>
              </HStack>
            </Card.Header>
            <Card.Body p={5}>
              {!user?.twoFactorEnabled ? (
                <Stack gap={3}>
                  <Button size="sm" variant="outline" loading={tfaBusy} onClick={() => void begin2fa()} w="fit-content">
                    Set up 2FA
                  </Button>
                  {setup ? (
                    <Stack gap={3}>
                      <Alert.Root status="info" variant="subtle" rounded="md">
                        <Alert.Indicator />
                        <Alert.Description fontSize="xs">
                          Secret: <code>{setup.secret}</code>
                        </Alert.Description>
                      </Alert.Root>
                      <Text fontSize="xs" wordBreak="break-all" color="fg.muted">
                        {setup.otpauthUrl}
                      </Text>
                      <Box p={3} rounded="md" bg="bg.subtle" borderWidth="1px" borderColor="border.muted">
                        <Text fontSize="xs" fontWeight="semibold" mb={1}>
                          Recovery codes (store offline)
                        </Text>
                        <Text fontSize="xs" fontFamily="mono" whiteSpace="pre-wrap">
                          {setup.recoveryCodes.join("\n")}
                        </Text>
                      </Box>
                      <Field label="Code from authenticator">
                        <Input
                          size="sm"
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                          autoComplete="one-time-code"
                          bg="bg.panel"
                        />
                      </Field>
                      <Button size="sm" colorPalette="brand" loading={tfaBusy} onClick={() => void enable2fa()} w="fit-content">
                        Enable 2FA
                      </Button>
                    </Stack>
                  ) : null}
                </Stack>
              ) : (
                <Stack gap={3}>
                  <Text fontSize="sm" color="fg.muted">
                    Two-factor is enabled for this login.
                  </Text>
                  <Field label="Password">
                    <PasswordInput size="sm" value={disablePassword} onChange={(e) => setDisablePassword(e.target.value)} bg="bg.panel" />
                  </Field>
                  <Field label="Authenticator code">
                    <Input
                      size="sm"
                      value={disableCode}
                      onChange={(e) => setDisableCode(e.target.value)}
                      autoComplete="one-time-code"
                      bg="bg.panel"
                    />
                  </Field>
                  <Button
                    size="sm"
                    colorPalette="red"
                    variant="outline"
                    loading={tfaBusy}
                    w="fit-content"
                    onClick={() =>
                      setConfirm({
                        kind: "disable2fa",
                        title: "Disable two-factor authentication?",
                        description: "Your account will only require email and password until you enable 2FA again.",
                      })
                    }
                  >
                    Disable 2FA
                  </Button>
                </Stack>
              )}
            </Card.Body>
          </Card.Root>
        </Stack>
      </SimpleGrid>

      <ConfirmDialog
        open={confirm != null}
        title={confirm?.title ?? ""}
        description={confirm?.description}
        confirmLabel={confirm?.kind === "pause" ? "Pause" : confirm?.kind === "replace" ? "Replace" : "Disable"}
        tone={confirm?.kind === "disable2fa" ? "danger" : "primary"}
        loading={busy || tfaBusy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm?.kind === "pause") void patchAccount({ status: "paused" });
          else if (confirm?.kind === "replace") void replace();
          else if (confirm?.kind === "disable2fa") void disable2fa();
        }}
      />
    </Stack>
  );
}
