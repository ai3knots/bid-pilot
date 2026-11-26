import { Alert, Box, Button, Card, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/api/client";
import { useAuth } from "@/auth/AuthContext";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";

/** Mirrors the server's rule (12 or more characters); the server has the final say. */
const MIN_LENGTH = 12;

/**
 * Shown instead of the app while an administrator-chosen password is still in use. Nothing else works until it is replaced:
 * the server answers every other call with PASSWORD_CHANGE_REQUIRED.
 */
export function ChangePasswordRequiredPage() {
  const { user, logout, refresh } = useAuth();
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < MIN_LENGTH) {
      setError(`The new password needs at least ${MIN_LENGTH} characters.`);
      return;
    }
    if (newPassword !== again) {
      setError("The two new passwords are different.");
      return;
    }
    setBusy(true);
    try {
      await api("/auth/change-password", { method: "POST", json: { oldPassword, newPassword } });
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not change the password");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box minH="100vh" display="grid" placeItems="center" bg="bg.canvas" color="fg" px={4} py={8}>
      <Card.Root as="form" onSubmit={onSubmit} variant="outline" bg="bg.panel" borderColor="border" rounded="lg" shadow="md" w="full" maxW="420px" data-testid="change-password-required">
        <Card.Body p={{ base: 6, sm: 8 }}>
          <HStack gap={2} mb={2}>
            <Box w={2.5} h={2.5} rounded="full" bg="brand.solid" />
            <Heading size="lg" color="fg" letterSpacing="-0.02em">
              Choose your password
            </Heading>
          </HStack>
          <Text fontSize="sm" color="fg.muted" mb={6}>
            An administrator set the password for {user?.email}. Replace it with one only you know to continue.
          </Text>
          <Stack gap={4}>
            <Field label="Current password">
              <PasswordInput aria-label="Current password" size="md" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} required autoComplete="current-password" disabled={busy} bg="bg.panel" />
            </Field>
            <Field label="New password">
              <PasswordInput aria-label="New password" size="md" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required autoComplete="new-password" disabled={busy} bg="bg.panel" />
            </Field>
            <Field label="New password again">
              <PasswordInput aria-label="New password again" size="md" value={again} onChange={(e) => setAgain(e.target.value)} required autoComplete="new-password" disabled={busy} bg="bg.panel" />
            </Field>
            {error ? (
              <Alert.Root status="error" variant="subtle" rounded="md" role="alert">
                <Alert.Indicator />
                <Alert.Description fontSize="sm">{error}</Alert.Description>
              </Alert.Root>
            ) : null}
            <Button type="submit" size="md" colorPalette="brand" loading={busy} disabled={busy}>
              Save password
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void logout()}>
              Sign out
            </Button>
          </Stack>
        </Card.Body>
      </Card.Root>
    </Box>
  );
}
