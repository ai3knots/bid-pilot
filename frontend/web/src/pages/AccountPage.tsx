import { Box, Button, Heading, Input, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";
import { api, ApiError } from "@/api/client";
import { useAuth } from "@/auth/AuthContext";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { toaster } from "@/components/ui/toaster";

export function AccountPage() {
  const { user, refresh } = useAuth();
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; recoveryCodes: string[] } | null>(null);
  const [code, setCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  const changePassword = async () => {
    try {
      await api("/auth/change-password", { method: "POST", json: { oldPassword, newPassword } });
      toaster.create({ title: "Password changed", type: "success" });
      setOldPassword("");
      setNewPassword("");
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    }
  };

  const begin2fa = async () => {
    try {
      const { data } = await api<{ secret: string; otpauthUrl: string; recoveryCodes: string[] }>("/auth/2fa/setup", { method: "POST", json: {} });
      setSetup(data);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    }
  };

  const enable2fa = async () => {
    try {
      await api("/auth/2fa/enable", { method: "POST", json: { code } });
      toaster.create({ title: "Two-factor enabled", type: "success" });
      setSetup(null);
      setCode("");
      await refresh();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    }
  };

  const disable2fa = async () => {
    try {
      await api("/auth/2fa/disable", { method: "POST", json: { password: disablePassword, code: disableCode } });
      toaster.create({ title: "Two-factor disabled", type: "success" });
      await refresh();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    }
  };

  return (
    <Stack gap={6} maxW="lg">
      <Heading size="md">Account</Heading>
      <Text fontSize="sm">
        Signed in as {user?.email} ({user?.role}) · 2FA {user?.twoFactorEnabled ? "on" : "off"}
      </Text>

      <Box bg="white" borderWidth="1px" rounded="md" p={4}>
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
          <Button colorPalette="teal" onClick={() => void changePassword()}>
            Update password
          </Button>
        </Stack>
      </Box>

      <Box bg="white" borderWidth="1px" rounded="md" p={4}>
        <Heading size="sm" mb={3}>
          Two-factor authentication
        </Heading>
        {!user?.twoFactorEnabled ? (
          <Stack gap={3}>
            <Button variant="outline" onClick={() => void begin2fa()}>
              Set up 2FA
            </Button>
            {setup && (
              <>
                <Text fontSize="sm">Scan or enter secret: {setup.secret}</Text>
                <Text fontSize="xs" wordBreak="break-all">
                  {setup.otpauthUrl}
                </Text>
                <Text fontSize="xs">Recovery codes: {setup.recoveryCodes.join(", ")}</Text>
                <Field label="Code from authenticator">
                  <Input value={code} onChange={(e) => setCode(e.target.value)} />
                </Field>
                <Button colorPalette="teal" onClick={() => void enable2fa()}>
                  Enable
                </Button>
              </>
            )}
          </Stack>
        ) : (
          <Stack gap={3}>
            <Field label="Password">
              <PasswordInput value={disablePassword} onChange={(e) => setDisablePassword(e.target.value)} />
            </Field>
            <Field label="Authenticator code">
              <Input value={disableCode} onChange={(e) => setDisableCode(e.target.value)} />
            </Field>
            <Button colorPalette="red" variant="outline" onClick={() => void disable2fa()}>
              Disable 2FA
            </Button>
          </Stack>
        )}
      </Box>
    </Stack>
  );
}
