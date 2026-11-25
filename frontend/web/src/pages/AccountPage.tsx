import { Button, Heading, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { KillSwitchOverview } from "@/api/types";
import { useAuth } from "@/auth/AuthContext";
import { PageHeader } from "@/components/layout/PageHeader";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Surface } from "@/components/ui/surface";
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
  const [busy, setBusy] = useState(false);
  const [killOverview, setKillOverview] = useState<KillSwitchOverview | null>(null);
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
    if (!oldPassword || newPassword.length < 8) {
      toaster.create({ title: "Enter current password and a new password (8+ chars)", type: "warning" });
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
    <Stack gap={6} maxW="lg">
      <PageHeader title="Account & Security" description="Freelancer connection, password, and two-factor security." />

      <Text fontSize="sm">
        Signed in as {user?.email} ({user?.role}) · 2FA {user?.twoFactorEnabled ? "on" : "off"}
      </Text>

      <Surface>
        <Heading size="sm" mb={3}>
          Freelancer accounts
        </Heading>
        {accounts.length === 0 ? (
          <Text fontSize="sm" color="fg.muted" mb={3}>
            No Freelancer accounts connected yet.
          </Text>
        ) : (
          <Stack gap={2} mb={4}>
            {accounts.map((a) => (
              <HStack key={a.id} justify="space-between" flexWrap="wrap" gap={2}>
                <Text fontSize="sm" fontWeight={a.id === accountId ? "700" : "500"}>
                  {a.label} · {a.status}
                  {a.freelancerUserId != null ? ` · FLN #${a.freelancerUserId}` : ""}
                  {a.autobidEnabled ? " · autobid on" : ""}
                  {a.token?.expired
                    ? " · token expired"
                    : a.token?.expiringSoon
                      ? ` · token expiring soon${a.token.daysLeft != null ? ` (${a.token.daysLeft}d left)` : ""}`
                      : a.token?.daysLeft != null
                        ? ` · ${a.token.daysLeft}d token left`
                        : ""}
                </Text>
                <Button size="xs" variant="outline" onClick={() => setAccountId(a.id)} disabled={a.id === accountId}>
                  {a.id === accountId ? "Selected" : "Select"}
                </Button>
              </HStack>
            ))}
          </Stack>
        )}

        {account && (
          <Stack gap={3} mb={4}>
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
                onClick={() => void patchAccount({ executionMode: account.executionMode === "auto" ? "assisted" : "auto" })}
              >
                Mode: {account.executionMode === "auto" ? "auto → assisted" : "assisted → auto"}
              </Button>
            </HStack>
            <HStack gap={2} align="flex-end">
              <Field label="Rename selected account">
                <Input
                  value={labelEdit}
                  onChange={(e) => setLabelEdit(e.target.value)}
                  placeholder={account.label}
                  aria-label="Account label"
                />
              </Field>
              <Button size="sm" variant="outline" loading={busy} onClick={() => void saveLabel()}>
                Save label
              </Button>
            </HStack>
          </Stack>
        )}

        <Stack gap={3}>
          <Field label="Account label (optional)">
            <Input value={connectLabel} onChange={(e) => setConnectLabel(e.target.value)} placeholder="Main profile" aria-label="Connect account label" />
          </Field>
          <Field label="Freelancer personal token">
            <PasswordInput value={connectToken} onChange={(e) => setConnectToken(e.target.value)} aria-label="Freelancer connect token" />
          </Field>
          <Button colorPalette="teal" loading={busy} onClick={() => void connect()}>
            Connect Freelancer account
          </Button>
        </Stack>

        {accountId != null && (
          <Stack gap={3} mt={6} pt={4} borderTopWidth="1px" borderColor="border">
            <Text fontSize="sm" fontWeight="600">
              Replace token for selected account
            </Text>
            <Field label="New Freelancer token">
              <PasswordInput value={replaceToken} onChange={(e) => setReplaceToken(e.target.value)} aria-label="Freelancer replace token" />
            </Field>
            <Button
              variant="outline"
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
          </Stack>
        )}
      </Surface>

      {user?.role === "admin" && killOverview && (
        <Surface>
          <Heading size="sm" mb={2}>
            Admin kill switch
          </Heading>
          <Text fontSize="sm" color="fg.muted" mb={3}>
            Emergency brake for automatic bidding. Manual bids remain allowed.
          </Text>
          <Stack gap={3}>
            <Field label="Reason">
              <Input value={killReason} onChange={(e) => setKillReason(e.target.value)} aria-label="Kill switch reason" />
            </Field>
            <HStack flexWrap="wrap" gap={2}>
              <Button
                size="sm"
                colorPalette={killOverview.global.active ? "teal" : "red"}
                variant={killOverview.global.active ? "outline" : "solid"}
                loading={busy}
                onClick={() => void setKill(!killOverview.global.active)}
              >
                {killOverview.global.active ? "Clear global kill switch" : "Activate global kill switch"}
              </Button>
              {accountId != null && (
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
              )}
            </HStack>
          </Stack>
        </Surface>
      )}

      <Surface>
        <Heading size="sm" mb={3}>
          Change password
        </Heading>
        <Stack gap={3}>
          <Field label="Current password">
            <PasswordInput value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} />
          </Field>
          <Field label="New password">
            <PasswordInput value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </Field>
          <Button colorPalette="teal" loading={pwdBusy} onClick={() => void changePassword()}>
            Update password
          </Button>
        </Stack>
      </Surface>

      <Surface>
        <Heading size="sm" mb={3}>
          Two-factor authentication
        </Heading>
        {!user?.twoFactorEnabled ? (
          <Stack gap={3}>
            <Button variant="outline" loading={tfaBusy} onClick={() => void begin2fa()}>
              Set up 2FA
            </Button>
            {setup && (
              <>
                <Text fontSize="sm">
                  Secret: <code>{setup.secret}</code>
                </Text>
                <Text fontSize="xs" wordBreak="break-all" color="fg.muted">
                  {setup.otpauthUrl}
                </Text>
                <Text fontSize="sm" fontWeight="600">
                  Recovery codes (store offline)
                </Text>
                <Text fontSize="xs" fontFamily="mono" whiteSpace="pre-wrap">
                  {setup.recoveryCodes.join("\n")}
                </Text>
                <Field label="Code from authenticator">
                  <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" />
                </Field>
                <Button colorPalette="teal" loading={tfaBusy} onClick={() => void enable2fa()}>
                  Enable 2FA
                </Button>
              </>
            )}
          </Stack>
        ) : (
          <Stack gap={3}>
            <Text fontSize="sm" color="fg.muted">
              Two-factor is enabled for this login.
            </Text>
            <Field label="Password">
              <PasswordInput value={disablePassword} onChange={(e) => setDisablePassword(e.target.value)} />
            </Field>
            <Field label="Authenticator code">
              <Input value={disableCode} onChange={(e) => setDisableCode(e.target.value)} autoComplete="one-time-code" />
            </Field>
            <Button
              colorPalette="red"
              variant="outline"
              loading={tfaBusy}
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
      </Surface>

      <ConfirmDialog
        open={confirm != null}
        title={confirm?.title ?? ""}
        description={confirm?.description}
        confirmLabel={confirm?.kind === "pause" ? "Pause" : confirm?.kind === "replace" ? "Replace" : "Disable"}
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
