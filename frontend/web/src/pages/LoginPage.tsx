import { Box, Button, Heading, Input, Stack, Text } from "@chakra-ui/react";
import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "@/api/client";
import { useAuth } from "@/auth/AuthContext";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";

export function LoginPage() {
  const { user, loading, login, verify2fa } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!loading && user) return <Navigate to="/" replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (challengeId) {
        await verify2fa(challengeId, code);
        navigate("/");
        return;
      }
      const result = await login(email, password, rememberMe);
      if ("twoFactorRequired" in result && result.twoFactorRequired) {
        setChallengeId(result.challengeId);
        return;
      }
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box minH="100vh" display="grid" placeItems="center" bg="gray.50" className="px-4">
      <Box as="form" onSubmit={onSubmit} bg="white" p={8} rounded="lg" shadow="sm" w="full" maxW="md" borderWidth="1px">
        <Heading size="lg" mb={2}>
          BidPilot
        </Heading>
        <Text color="fg.muted" mb={6}>
          Sign in to manage Freelancer accounts and bids.
        </Text>
        <Stack gap={4}>
          {!challengeId ? (
            <>
              <Field label="Email">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
              </Field>
              <Field label="Password">
                <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
              </Field>
              <Checkbox checked={rememberMe} onCheckedChange={(d) => setRememberMe(!!d.checked)}>
                Remember me
              </Checkbox>
            </>
          ) : (
            <Field label="Authenticator code">
              <Input value={code} onChange={(e) => setCode(e.target.value)} required autoComplete="one-time-code" />
            </Field>
          )}
          {error && (
            <Text color="red.600" fontSize="sm">
              {error}
            </Text>
          )}
          <Button type="submit" colorPalette="teal" loading={busy}>
            {challengeId ? "Verify" : "Sign in"}
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}
