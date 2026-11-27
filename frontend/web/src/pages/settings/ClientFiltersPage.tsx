import {
  Alert,
  Box,
  Button,
  HStack,
  Input,
  SegmentGroup,
  SimpleGrid,
  Stack,
  Switch as ChakraSwitch,
  Tag,
  Text,
  Wrap,
} from "@chakra-ui/react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { UnitNumberInput } from "@/components/ui/number-input";
import { useFilters } from "@/hooks/useFilters";

const RATING_OPTS = [
  { value: "0", label: "Off" },
  { value: "1", label: "1★" },
  { value: "2", label: "2★" },
  { value: "3", label: "3★" },
  { value: "4", label: "4★" },
  { value: "5", label: "5★" },
] as const;

const WINDOW_OPTS = [
  { value: "entire_history", label: "Entire history" },
  { value: "last12months", label: "Last 12 months" },
  { value: "last3months", label: "Last 3 months" },
] as const;

export function ClientFiltersPage() {
  const { accountId, form, patch, loading, error, load } = useFilters("bid");
  const [paymentVerified, setPaymentVerified] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [depositMade, setDepositMade] = useState(false);
  const [identityVerified, setIdentityVerified] = useState(false);
  const [rating, setRating] = useState(0);
  const [ratingWindow, setRatingWindow] = useState<"entire_history" | "last12months" | "last3months">("entire_history");
  const [projects, setProjects] = useState<number | null>(0);
  const [usernames, setUsernames] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!form) return;
    setPaymentVerified(Boolean(form.requirePaymentVerified));
    setEmailVerified(Boolean(form.requireEmailVerified));
    setDepositMade(Boolean(form.requireDepositMade));
    setIdentityVerified(Boolean(form.requireIdentityVerified));
    setRating(form.minRating == null || form.minRating <= 0 ? 0 : Math.round(form.minRating));
    setRatingWindow(form.ratingWindow ?? "entire_history");
    setProjects(form.minClientReviews ?? 0);
    setUsernames([...(form.blockedClientUsernames ?? [])]);
  }, [form]);

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;
  if (error && !form) {
    return (
      <Alert.Root status="error" variant="subtle" rounded="md">
        <Alert.Indicator />
        <Alert.Content>
          <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
            <Alert.Description fontSize="sm">{error}</Alert.Description>
            <Button size="xs" variant="outline" onClick={() => void load()}>
              Retry
            </Button>
          </HStack>
        </Alert.Content>
      </Alert.Root>
    );
  }
  if (!form) return <CardSkeleton count={1} />;

  const parseUsernames = (raw: string) =>
    raw
      .split(/[,\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);

  const addUsername = () => {
    const parts = parseUsernames(draft);
    if (!parts.length) return;
    setUsernames((prev) => [...new Set([...prev, ...parts])]);
    setDraft("");
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addUsername();
    }
  };

  const submit = () => {
    const pendingParts = parseUsernames(draft);
    const nextUsernames = pendingParts.length ? [...new Set([...usernames, ...pendingParts])] : usernames;
    if (pendingParts.length) {
      setUsernames(nextUsernames);
      setDraft("");
    }
    setSaving(true);
    void patch({
      requirePaymentVerified: paymentVerified,
      requireEmailVerified: emailVerified,
      requireDepositMade: depositMade,
      requireIdentityVerified: identityVerified,
      minRating: rating <= 0 ? null : rating,
      ratingWindow,
      allowUnratedClients: rating <= 0,
      minClientReviews: projects ?? 0,
      blockedClientUsernames: nextUsernames,
    }).finally(() => setSaving(false));
  };

  const verificationFlags = [
    { id: "payment_verified", label: "Payment verified", sub: "Require Freelancer payment verification", checked: paymentVerified, onChange: setPaymentVerified },
    { id: "email_verified", label: "Email verified", sub: "Require verified client email", checked: emailVerified, onChange: setEmailVerified },
    { id: "deposit_made", label: "Deposit made", sub: "Require prior Freelancer deposit", checked: depositMade, onChange: setDepositMade },
    { id: "identity_verified", label: "Identity verified", sub: "Require KYC / ID verification", checked: identityVerified, onChange: setIdentityVerified },
  ];

  return (
    <SettingsCard title="Client Filters" onSubmit={submit} submitting={saving || loading}>
      <Stack gap={5}>
        <SettingsNotice>
          You will see projects on the search page regardless of these filters, however those projects will always be
          ignored when auto bidding is enabled.
        </SettingsNotice>

        <SimpleGrid columns={{ base: 1, lg: 2 }} gap={3}>
          {verificationFlags.map((flag) => (
            <ChakraSwitch.Root
              key={flag.id}
              ids={{ hiddenInput: flag.id }}
              size="md"
              colorPalette="brand"
              checked={flag.checked}
              onCheckedChange={(d) => flag.onChange(d.checked)}
              w="full"
              justifyContent="space-between"
              gap={3}
              px={4}
              py={3}
              rounded="md"
              borderWidth="1px"
              borderColor={flag.checked ? "brand.300" : "border.muted"}
              bg={flag.checked ? "brand.subtle" : "bg.panel"}
              cursor="pointer"
              transition="background 0.15s ease, border-color 0.15s ease"
            >
              <ChakraSwitch.HiddenInput aria-label={flag.label} />
              <Stack gap={0.5} minW="0" flex="1">
                <ChakraSwitch.Label fontSize="sm" fontWeight="medium" color="fg" cursor="pointer">
                  {flag.label}
                </ChakraSwitch.Label>
                <Text fontSize="xs" color="fg.muted">
                  {flag.sub}
                </Text>
              </Stack>
              <ChakraSwitch.Control flexShrink={0}>
                <ChakraSwitch.Thumb />
              </ChakraSwitch.Control>
            </ChakraSwitch.Root>
          ))}
        </SimpleGrid>

        <SimpleGrid columns={{ base: 1, xl: 2 }} gap={4}>
          <Field label="Minimum rating">
            <SegmentGroup.Root
              size="sm"
              value={String(rating)}
              onValueChange={(d) => {
                if (d.value != null) setRating(Number(d.value));
              }}
              w="fit-content"
              maxW="full"
              overflowX="auto"
            >
              <SegmentGroup.Indicator />
              {RATING_OPTS.map((opt) => (
                <SegmentGroup.Item key={opt.value} value={opt.value} cursor="pointer">
                  <SegmentGroup.ItemText>{opt.label}</SegmentGroup.ItemText>
                  <SegmentGroup.ItemHiddenInput />
                </SegmentGroup.Item>
              ))}
            </SegmentGroup.Root>
          </Field>

          <Field label="Rating window">
            <SegmentGroup.Root
              size="sm"
              value={ratingWindow}
              onValueChange={(d) => {
                if (d.value === "entire_history" || d.value === "last12months" || d.value === "last3months") {
                  setRatingWindow(d.value);
                }
              }}
              w="fit-content"
              maxW="full"
              overflowX="auto"
            >
              <SegmentGroup.Indicator />
              {WINDOW_OPTS.map((opt) => (
                <SegmentGroup.Item key={opt.value} value={opt.value} cursor="pointer">
                  <SegmentGroup.ItemText>{opt.label}</SegmentGroup.ItemText>
                  <SegmentGroup.ItemHiddenInput />
                </SegmentGroup.Item>
              ))}
            </SegmentGroup.Root>
          </Field>
        </SimpleGrid>

        <Field
          label="Minimum reviews (when reported)"
          helperText="Applies when Freelancer includes client review counts; omitted counts pass through."
          maxW="260px"
        >
          <UnitNumberInput
            id="projects"
            aria-label="Minimum projects"
            min={0}
            unit="reviews"
            value={projects}
            onValueChange={setProjects}
          />
        </Field>

        <Field
          label="Blacklisted clients (press enter or comma to add username)"
          helperText="Applies only when Freelancer includes the client's username on project details (often omitted by the project API)."
        >
          <Box
            w="full"
            borderWidth="1px"
            borderColor="border"
            rounded="md"
            p={2.5}
            bg="bg.panel"
            _focusWithin={{
              borderColor: "brand.focusRing",
              outlineWidth: "2px",
              outlineColor: "brand.focusRing",
              outlineOffset: "0px",
            }}
          >
            <Wrap gap={2} align="center">
              {usernames.map((u) => (
                <Tag.Root key={u} size="md" variant="subtle" colorPalette="red">
                  <Tag.Label>{u}</Tag.Label>
                  <Tag.EndElement>
                    <Tag.CloseTrigger
                      aria-label={`Remove ${u}`}
                      cursor="pointer"
                      onClick={() => setUsernames((prev) => prev.filter((x) => x !== u))}
                    />
                  </Tag.EndElement>
                </Tag.Root>
              ))}
              <Input
                id="blacklist"
                aria-label="Blacklisted clients"
                size="sm"
                variant="flushed"
                border="none"
                boxShadow="none"
                outline="none"
                spellCheck={false}
                placeholder="Enter usernames here…"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onKey}
                onBlur={addUsername}
                flex="1"
                minW="180px"
                h="30px"
              />
            </Wrap>
          </Box>
        </Field>
      </Stack>
    </SettingsCard>
  );
}
