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
        if (!code.trim()) {
          setError("Enter the authenticator code");
          return;
        }
        await verify2fa(challengeId, code.trim());
        navigate("/");
        return;
      }
      if (!email.trim() || !password) {
        setError("Email and password are required");
        return;
      }
      const result = await login(email.trim(), password, rememberMe);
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
    <Box minH="100vh" display="grid" placeItems="center" bg="bg.canvas" color="fg" className="px-4">
      <Box
        as="form"
        onSubmit={onSubmit}
        bg="bg.panel"
        color="fg"
        p={8}
        rounded="lg"
        shadow="md"
        w="full"
        maxW="md"
        borderWidth="1px"
        borderColor="border"
      >
        <Heading size="lg" mb={2} color="fg" letterSpacing="-0.02em">
          BidPilot
        </Heading>
        <Text color="fg.muted" mb={6}>
          {challengeId ? "Enter the code from your authenticator app." : "Sign in to manage Freelancer accounts and bids."}
        </Text>
        <Stack gap={4}>
          {!challengeId ? (
            <>
              <Field label="Email">
                <Input aria-label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" disabled={busy} />
              </Field>
              <Field label="Password">
                <PasswordInput aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" disabled={busy} />
              </Field>
              <Checkbox checked={rememberMe} onCheckedChange={(d) => setRememberMe(!!d.checked)} disabled={busy}>
                Remember me
              </Checkbox>
            </>
          ) : (
            <>
              <Field label="Authenticator code">
                <Input aria-label="Authenticator code" value={code} onChange={(e) => setCode(e.target.value)} required autoComplete="one-time-code" disabled={busy} />
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setChallengeId(null);
                  setCode("");
                  setError(null);
                }}
              >
                Back to email sign-in
              </Button>
            </>
          )}
          {error && (
            <Text color="red.700" fontSize="sm" fontWeight="500" role="alert">
              {error}
            </Text>
          )}
          <Button type="submit" colorPalette="teal" loading={busy} disabled={busy}>
            {challengeId ? "Verify" : "Sign in"}
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}
