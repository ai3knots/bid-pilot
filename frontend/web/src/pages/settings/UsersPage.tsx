import { Badge, Button, Card, HStack, Input, Separator, Stack, Table, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuKeyRound, LuPlus, LuUserPlus } from "react-icons/lu";
import { api, ApiError } from "@/api/client";
import type { AdminAccount, AdminUser } from "@/api/types";
import { useAuth } from "@/auth/AuthContext";
import { PageHeader } from "@/components/layout/PageHeader";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { TableSkeleton } from "@/components/ui/loading-skeleton";
import { AppNativeSelect } from "@/components/ui/native-select";
import { PasswordInput } from "@/components/ui/password-input";
import { toaster } from "@/components/ui/toaster";

/** Mirrors the server's rule (12 or more characters); the server has the final say. */
const MIN_PASSWORD = 12;

type Panel = { kind: "password" | "account"; user: AdminUser } | null;
type Confirm = { kind: "disable" | "enable" | "reset2fa"; user: AdminUser } | null;

const errorText = (e: unknown, fallback: string): string => (e instanceof ApiError ? e.message : fallback);

function tokenText(a: AdminAccount): string {
  if (!a.token) return "No token";
  if (a.token.expired) return "Expired";
  return a.token.daysLeft != null ? `${a.token.daysLeft}d left${a.token.expiringSoon ? " (soon)" : ""}` : "Active";
}

export function UsersPage() {
  const { user: me, refresh } = useAuth();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [busy, setBusy] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"operator" | "admin">("operator");
  const [token, setToken] = useState("");
  const [label, setLabel] = useState("");

  const [panel, setPanel] = useState<Panel>(null);
  const [panelPassword, setPanelPassword] = useState("");
  const [panelToken, setPanelToken] = useState("");
  const [panelLabel, setPanelLabel] = useState("");
  const [confirm, setConfirm] = useState<Confirm>(null);

  const load = useCallback(async () => {
    try {
      const [u, a] = await Promise.all([api<AdminUser[]>("/admin/users"), api<AdminAccount[]>("/admin/accounts")]);
      setUsers(u.data);
      setAccounts(a.data);
    } catch (e) {
      setUsers((prev) => prev ?? []);
      toaster.create({ title: errorText(e, "Could not load users"), type: "error" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one change, then reloads the lists; every failure shows the server's own message. */
  const run = async (work: () => Promise<void>, failed: string): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      await load();
      return true;
    } catch (e) {
      toaster.create({ title: errorText(e, failed), type: "error" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const resetAddForm = () => {
    setShowAdd(false);
    setEmail("");
    setPassword("");
    setRole("operator");
    setToken("");
    setLabel("");
  };

  const addUser = async () => {
    if (!email.trim() || password.length < MIN_PASSWORD) {
      toaster.create({ title: `Enter an email and a temporary password of ${MIN_PASSWORD}+ characters`, type: "warning" });
      return;
    }
    setBusy(true);
    let created: AdminUser | null = null;
    try {
      created = (await api<AdminUser>("/admin/users", { method: "POST", json: { email: email.trim(), password, role } })).data;
      if (token.trim()) {
        await api(`/admin/users/${created.id}/accounts`, { method: "POST", json: { token: token.trim(), ...(label.trim() ? { label: label.trim() } : {}) } });
      }
      toaster.create({ title: `Created ${created.email}`, description: "They must choose their own password when they first sign in.", type: "success" });
      resetAddForm();
    } catch (e) {
      // The person may exist even if connecting the account failed: say which half worked.
      toaster.create({
        title: created ? `${created.email} was created, but the account was not connected` : errorText(e, "Could not create the user"),
        description: created ? errorText(e, "Connect it with the Connect account action.") : undefined,
        type: "error",
      });
      if (created) resetAddForm();
    } finally {
      setBusy(false);
      await load();
    }
  };

  const changeRole = (u: AdminUser, next: "admin" | "operator") =>
    run(async () => {
      await api(`/admin/users/${u.id}`, { method: "PATCH", json: { role: next } });
      toaster.create({ title: `${u.email} is now ${next === "admin" ? "an administrator" : "an operator"}`, type: "success" });
      if (u.id === me?.id) await refresh();
    }, "Could not change the role");

  const applyConfirm = async () => {
    if (!confirm) return;
    const { kind, user: u } = confirm;
    const ok = await run(async () => {
      if (kind === "reset2fa") {
        await api(`/admin/users/${u.id}/reset-2fa`, { method: "POST", json: {} });
        toaster.create({ title: `Two-factor sign-in turned off for ${u.email}`, type: "success" });
      } else {
        await api(`/admin/users/${u.id}`, { method: "PATCH", json: { disabled: kind === "disable" } });
        toaster.create({ title: kind === "disable" ? `${u.email} was disabled` : `${u.email} was enabled`, type: "success" });
        if (u.id === me?.id) await refresh();
      }
    }, "Could not make that change");
    if (ok) setConfirm(null);
  };

  const submitPanel = async () => {
    if (!panel) return;
    if (panel.kind === "password") {
      if (panelPassword.length < MIN_PASSWORD) {
        toaster.create({ title: `The temporary password needs ${MIN_PASSWORD}+ characters`, type: "warning" });
        return;
      }
      const ok = await run(async () => {
        await api(`/admin/users/${panel.user.id}/reset-password`, { method: "POST", json: { password: panelPassword } });
        toaster.create({ title: `Password reset for ${panel.user.email}`, description: "They are signed out and must choose a new password.", type: "success" });
      }, "Could not reset the password");
      if (ok) closePanel();
      return;
    }
    if (panelToken.trim().length < 8) {
      toaster.create({ title: "Paste the Freelancer personal token", type: "warning" });
      return;
    }
    const ok = await run(async () => {
      await api(`/admin/users/${panel.user.id}/accounts`, { method: "POST", json: { token: panelToken.trim(), ...(panelLabel.trim() ? { label: panelLabel.trim() } : {}) } });
      toaster.create({ title: `Freelancer account connected for ${panel.user.email}`, type: "success" });
    }, "Could not connect the account");
    if (ok) closePanel();
  };

  const closePanel = () => {
    setPanel(null);
    setPanelPassword("");
    setPanelToken("");
    setPanelLabel("");
  };

  return (
    <Stack gap={4} data-testid="users-page">
      <PageHeader
        title="Users"
        actions={
          !showAdd ? (
            <Button size="sm" colorPalette="brand" onClick={() => setShowAdd(true)}>
              <LuPlus size={14} />
              Add User
            </Button>
          ) : null
        }
      />

      <SettingsNotice>
        Each person signs in with their own email and sees only their own Freelancer accounts. You choose a temporary password; they must replace it the first time they sign in. Operators can rename
        their account and replace its token, but only an administrator connects accounts. Disabling a person signs them out and pauses their accounts.
      </SettingsNotice>

      {showAdd ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs" data-testid="add-user-form">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <Card.Title fontSize="sm" fontWeight="semibold">
              New user
            </Card.Title>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={3} maxW="520px">
              <Field label="Email">
                <Input size="sm" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="New user email" autoComplete="off" bg="bg.panel" />
              </Field>
              <Field label="Temporary password">
                <PasswordInput size="sm" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Temporary password" autoComplete="new-password" bg="bg.panel" />
              </Field>
              <Field label="Role">
                <AppNativeSelect value={role} onChange={(e) => setRole(e.target.value as "operator" | "admin")} aria-label="New user role" maxW="240px">
                  <option value="operator">Operator: their own accounts only</option>
                  <option value="admin">Administrator: everything</option>
                </AppNativeSelect>
              </Field>
              <Separator />
              <Text fontSize="sm" fontWeight="semibold">
                Freelancer account (optional, can be connected later)
              </Text>
              <Field label="Account label">
                <Input size="sm" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="New user account label" placeholder="Main profile" bg="bg.panel" />
              </Field>
              <Field label="Freelancer personal token">
                <PasswordInput size="sm" value={token} onChange={(e) => setToken(e.target.value)} aria-label="New user Freelancer token" autoComplete="off" bg="bg.panel" />
              </Field>
              <HStack gap={2}>
                <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void addUser()}>
                  <LuUserPlus size={14} />
                  Create user
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={resetAddForm}>
                  Cancel
                </Button>
              </HStack>
            </Stack>
          </Card.Body>
        </Card.Root>
      ) : null}

      {users === null ? (
        <TableSkeleton rows={4} />
      ) : (
        <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md" bg="bg.panel" shadow="xs">
          <Table.Root size="md">
            <Table.Header bg="bg.subtle">
              <Table.Row>
                <Table.ColumnHeader minW="240px" fontSize="sm" fontWeight="semibold">
                  Person
                </Table.ColumnHeader>
                <Table.ColumnHeader minW="150px" fontSize="sm" fontWeight="semibold">
                  Role
                </Table.ColumnHeader>
                <Table.ColumnHeader minW="200px" fontSize="sm" fontWeight="semibold">
                  Status
                </Table.ColumnHeader>
                <Table.ColumnHeader w="90px" fontSize="sm" fontWeight="semibold">
                  Accounts
                </Table.ColumnHeader>
                <Table.ColumnHeader minW="340px" fontSize="sm" fontWeight="semibold">
                  Actions
                </Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {users.map((u) => (
                <Table.Row key={u.id} data-testid="user-row">
                  <Table.Cell verticalAlign="top">
                    <HStack gap={2} flexWrap="wrap">
                      <Text fontSize="sm" fontWeight="medium" color="fg">
                        {u.email}
                      </Text>
                      {u.id === me?.id ? (
                        <Badge size="xs" variant="subtle" colorPalette="brand">
                          you
                        </Badge>
                      ) : null}
                    </HStack>
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    <AppNativeSelect
                      size="xs"
                      value={u.role}
                      disabled={busy}
                      onChange={(e) => void changeRole(u, e.target.value as "admin" | "operator")}
                      aria-label={`Role of ${u.email}`}
                    >
                      <option value="operator">Operator</option>
                      <option value="admin">Administrator</option>
                    </AppNativeSelect>
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    <HStack gap={1.5} flexWrap="wrap">
                      <Badge size="xs" variant="subtle" colorPalette={u.disabled ? "red" : "green"}>
                        {u.disabled ? "Disabled" : "Active"}
                      </Badge>
                      {u.twoFactorEnabled ? (
                        <Badge size="xs" variant="subtle" colorPalette="green">
                          2FA on
                        </Badge>
                      ) : null}
                      {u.mustChangePassword ? (
                        <Badge size="xs" variant="subtle" colorPalette="orange">
                          must set password
                        </Badge>
                      ) : null}
                    </HStack>
                  </Table.Cell>
                  <Table.Cell verticalAlign="top" className="tabular-nums">
                    {u.accountCount}
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    <HStack gap={1.5} flexWrap="wrap">
                      <Button size="xs" variant="outline" disabled={busy || u.disabled} onClick={() => setPanel({ kind: "account", user: u })}>
                        <LuUserPlus size={12} />
                        Connect account
                      </Button>
                      <Button size="xs" variant="outline" disabled={busy} onClick={() => setPanel({ kind: "password", user: u })}>
                        <LuKeyRound size={12} />
                        Reset password
                      </Button>
                      {u.twoFactorEnabled ? (
                        <Button size="xs" variant="outline" disabled={busy} onClick={() => setConfirm({ kind: "reset2fa", user: u })}>
                          Reset 2FA
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="outline"
                        colorPalette={u.disabled ? "brand" : "red"}
                        disabled={busy}
                        onClick={() => setConfirm({ kind: u.disabled ? "enable" : "disable", user: u })}
                      >
                        {u.disabled ? "Enable" : "Disable"}
                      </Button>
                    </HStack>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Table.ScrollArea>
      )}

      {panel ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="brand.300" shadow="xs" data-testid="user-panel">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <Card.Title fontSize="sm" fontWeight="semibold">
              {panel.kind === "password" ? `Reset password for ${panel.user.email}` : `Connect a Freelancer account for ${panel.user.email}`}
            </Card.Title>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={3} maxW="520px">
              {panel.kind === "password" ? (
                <Field label="Temporary password">
                  <PasswordInput size="sm" value={panelPassword} onChange={(e) => setPanelPassword(e.target.value)} aria-label="New temporary password" autoComplete="new-password" bg="bg.panel" />
                </Field>
              ) : (
                <>
                  <Field label="Account label (optional)">
                    <Input size="sm" value={panelLabel} onChange={(e) => setPanelLabel(e.target.value)} aria-label="Account label" bg="bg.panel" />
                  </Field>
                  <Field label="Freelancer personal token">
                    <PasswordInput size="sm" value={panelToken} onChange={(e) => setPanelToken(e.target.value)} aria-label="Freelancer token" autoComplete="off" bg="bg.panel" />
                  </Field>
                </>
              )}
              <HStack gap={2}>
                <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void submitPanel()}>
                  {panel.kind === "password" ? "Reset password" : "Connect account"}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={closePanel}>
                  Cancel
                </Button>
              </HStack>
            </Stack>
          </Card.Body>
        </Card.Root>
      ) : null}

      <Text fontSize="md" fontWeight="semibold" color="fg" pt={2}>
        All Freelancer accounts
      </Text>
      <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md" bg="bg.panel" shadow="xs">
        <Table.Root size="md">
          <Table.Header bg="bg.subtle">
            <Table.Row>
              <Table.ColumnHeader minW="200px" fontSize="sm" fontWeight="semibold">
                Account
              </Table.ColumnHeader>
              <Table.ColumnHeader minW="220px" fontSize="sm" fontWeight="semibold">
                Owner
              </Table.ColumnHeader>
              <Table.ColumnHeader minW="180px" fontSize="sm" fontWeight="semibold">
                Status
              </Table.ColumnHeader>
              <Table.ColumnHeader minW="120px" fontSize="sm" fontWeight="semibold">
                Token
              </Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {accounts.length === 0 ? (
              <Table.Row>
                <Table.Cell colSpan={4}>
                  <Text fontSize="sm" color="fg.muted">
                    No Freelancer accounts are connected yet.
                  </Text>
                </Table.Cell>
              </Table.Row>
            ) : (
              accounts.map((a) => (
                <Table.Row key={a.id} data-testid="admin-account-row">
                  <Table.Cell verticalAlign="top">
                    <Text fontSize="sm" fontWeight="medium" color="fg">
                      {a.label}
                    </Text>
                    {a.freelancerUserId != null ? (
                      <Text fontSize="xs" color="fg.muted" className="tabular-nums">
                        FLN #{a.freelancerUserId}
                      </Text>
                    ) : null}
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    <Text fontSize="sm">{a.ownerEmail}</Text>
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    <HStack gap={1.5} flexWrap="wrap">
                      <Badge size="xs" variant="subtle" colorPalette={a.status === "active" ? "green" : "orange"}>
                        {a.status}
                      </Badge>
                      {a.autobidEnabled ? (
                        <Badge size="xs" variant="solid" colorPalette="brand">
                          autobid on
                        </Badge>
                      ) : null}
                    </HStack>
                    {a.pausedReason ? (
                      <Text fontSize="xs" color="fg.muted" mt={1}>
                        {a.pausedReason}
                      </Text>
                    ) : null}
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    <Text fontSize="sm" color={a.token?.expired ? "red.600" : a.token?.expiringSoon ? "orange.600" : "fg"}>
                      {tokenText(a)}
                    </Text>
                  </Table.Cell>
                </Table.Row>
              ))
            )}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.kind === "disable"
            ? `Disable ${confirm.user.email}?`
            : confirm?.kind === "enable"
              ? `Enable ${confirm.user.email}?`
              : `Turn off two-factor sign-in for ${confirm?.user.email ?? ""}?`
        }
        description={
          confirm?.kind === "disable"
            ? "They are signed out everywhere and cannot sign in. Their active accounts are paused, so nothing bids, polls or imports for them. The last administrator cannot be disabled."
            : confirm?.kind === "enable"
              ? "They can sign in again, and the accounts that were paused because of the disable are resumed."
              : "They are signed out and can sign in with their password alone. They can set two-factor up again afterwards."
        }
        confirmLabel={confirm?.kind === "enable" ? "Enable" : confirm?.kind === "disable" ? "Disable" : "Turn off"}
        tone={confirm?.kind === "enable" ? "primary" : "danger"}
        loading={busy}
        onConfirm={() => void applyConfirm()}
        onCancel={() => setConfirm(null)}
      />
    </Stack>
  );
}
