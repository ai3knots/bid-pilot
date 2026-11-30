import {
  Alert,
  Button,
  Card,
  HStack,
  SimpleGrid,
  Stack,
  Switch as ChakraSwitch,
  Text,
} from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { AiOnlyCard } from "@/components/settings/AiOnlyCard";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { UnitNumberInput } from "@/components/ui/number-input";
import { SaveBar } from "@/components/ui/save-bar";
import { useFilters, type FilterView } from "@/hooks/useFilters";

const INHERIT = [
  { id: "payment", label: "Payment verified" },
  { id: "email", label: "Email verified" },
  { id: "deposit", label: "Deposit made" },
  { id: "rating", label: "Minimum rating" },
  { id: "minFixed", label: "Min fixed budget" },
  { id: "minHourly", label: "Min hourly rate" },
  { id: "countries", label: "Country lists" },
] as const;

export function AiBidsSettingsPage() {
  const { accountId, form, setForm, patch, load, loading, error } = useFilters("ai");
  const [baseline, setBaseline] = useState<FilterView | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (form && !baseline) setBaseline(structuredClone(form));
  }, [form, baseline]);

  useEffect(() => {
    setBaseline(null);
  }, [accountId]);

  const dirty = useMemo(() => {
    if (!form || !baseline) return false;
    return JSON.stringify(form) !== JSON.stringify(baseline);
  }, [form, baseline]);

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
  if (!form) return <CardSkeleton count={2} />;

  const inherit = new Set(form.inheritFields ?? []);

  const save = async () => {
    setSaving(true);
    try {
      const saved = await patch({
        inheritFields: form.inheritFields,
        requirePaymentVerified: form.requirePaymentVerified,
        requireEmailVerified: form.requireEmailVerified,
        requireDepositMade: form.requireDepositMade,
        requireIdentityVerified: form.requireIdentityVerified,
        minRating: form.minRating,
        ratingWindow: form.ratingWindow,
        allowUnratedClients: form.allowUnratedClients,
        minFixedUsd: form.minFixedUsd,
        minHourlyUsd: form.minHourlyUsd,
        minClientReviews: form.minClientReviews,
        minMatchingSkills: form.minMatchingSkills,
        minMatchRatio: form.minMatchRatio,
      });
      if (saved) setBaseline(structuredClone(saved));
    } finally {
      setSaving(false);
    }
  };

  const overrideSwitches = [
    {
      label: "Require payment verified",
      checked: form.requirePaymentVerified,
      onChange: (checked: boolean) => setForm({ ...form, requirePaymentVerified: checked }),
    },
    {
      label: "Require email verified",
      checked: form.requireEmailVerified,
      onChange: (checked: boolean) => setForm({ ...form, requireEmailVerified: checked }),
    },
    {
      label: "Require deposit made",
      checked: form.requireDepositMade,
      onChange: (checked: boolean) => setForm({ ...form, requireDepositMade: checked }),
    },
  ];

  return (
    <Stack gap={4}>
      <PageHeader title="AI Bids Settings" />

      <AiOnlyCard accountId={accountId} />

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <Card.Title fontSize="sm" fontWeight="semibold">
            Inherit from bid filters
          </Card.Title>
        </Card.Header>
        <Card.Body p={5}>
          <Stack gap={3}>
            <Text fontSize="sm" color="fg.muted">
              Checked groups copy values from Project Filters / Client Filters when AI evaluates a bid.
            </Text>
            <SimpleGrid columns={{ base: 1, sm: 2, xl: 3 }} gap={2.5}>
              {INHERIT.map((opt) => (
                <Checkbox
                  key={opt.id}
                  size="sm"
                  cursor="pointer"
                  checked={inherit.has(opt.id)}
                  onCheckedChange={(d) => {
                    const next = new Set(inherit);
                    if (d.checked) next.add(opt.id);
                    else next.delete(opt.id);
                    setForm({ ...form, inheritFields: [...next] });
                  }}
                >
                  <Text fontSize="sm">{opt.label}</Text>
                </Checkbox>
              ))}
            </SimpleGrid>
          </Stack>
        </Card.Body>
      </Card.Root>

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <Card.Title fontSize="sm" fontWeight="semibold">
            AI overrides
          </Card.Title>
        </Card.Header>
        <Card.Body p={5}>
          <Stack gap={5}>
            <SimpleGrid columns={{ base: 1, sm: 2 }} gap={4} maxW="640px">
              <Field label="Min fixed USD">
                <UnitNumberInput
                  min={0}
                  prefix="$"
                  unit="USD"
                  value={form.minFixedUsd}
                  onValueChange={(v) => setForm({ ...form, minFixedUsd: v ?? 0 })}
                />
              </Field>
              <Field label="Min hourly USD">
                <UnitNumberInput
                  min={0}
                  prefix="$"
                  unit="USD/hr"
                  value={form.minHourlyUsd}
                  onValueChange={(v) => setForm({ ...form, minHourlyUsd: v ?? 0 })}
                />
              </Field>
              <Field label="Min client reviews (when reported)">
                <UnitNumberInput
                  min={0}
                  unit="reviews"
                  value={form.minClientReviews ?? 0}
                  onValueChange={(v) => setForm({ ...form, minClientReviews: v ?? 0 })}
                />
              </Field>
              <Field label="Min rating (blank = off)">
                <UnitNumberInput
                  min={0}
                  max={5}
                  step={0.1}
                  unit="★"
                  placeholder="Off"
                  value={form.minRating}
                  onValueChange={(v) =>
                    setForm({
                      ...form,
                      minRating: v,
                      allowUnratedClients: v == null || v <= 0,
                    })
                  }
                />
              </Field>
            </SimpleGrid>

            <SimpleGrid columns={{ base: 1, lg: 3 }} gap={3}>
              {overrideSwitches.map((sw) => (
                <ChakraSwitch.Root
                  key={sw.label}
                  size="md"
                  colorPalette="brand"
                  checked={sw.checked}
                  onCheckedChange={(d) => sw.onChange(d.checked)}
                  w="full"
                  justifyContent="space-between"
                  gap={3}
                  px={3.5}
                  py={2.5}
                  rounded="md"
                  borderWidth="1px"
                  borderColor={sw.checked ? "brand.300" : "border.muted"}
                  bg={sw.checked ? "brand.subtle" : "bg.panel"}
                  cursor="pointer"
                >
                  <ChakraSwitch.HiddenInput aria-label={sw.label} />
                  <ChakraSwitch.Label fontSize="sm" cursor="pointer">
                    {sw.label}
                  </ChakraSwitch.Label>
                  <ChakraSwitch.Control flexShrink={0}>
                    <ChakraSwitch.Thumb />
                  </ChakraSwitch.Control>
                </ChakraSwitch.Root>
              ))}
            </SimpleGrid>

            <SaveBar
              dirty={dirty}
              loading={saving || loading}
              onSave={() => void save()}
              onReset={() => {
                if (baseline) setForm(structuredClone(baseline));
                else void load();
              }}
            />
          </Stack>
        </Card.Body>
      </Card.Root>
    </Stack>
  );
}
