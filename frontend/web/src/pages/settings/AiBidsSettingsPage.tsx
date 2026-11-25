import {
  Button,
  Card,
  HStack,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/layout/PageHeader";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { UnitNumberInput } from "@/components/ui/number-input";
import { SaveBar } from "@/components/ui/save-bar";
import { Switch } from "@/components/ui/switch";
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
  const { accountId, form, setForm, patch, load, loading } = useFilters("ai");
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
  if (!form) return <CardSkeleton count={2} />;

  const inherit = new Set(form.inheritFields ?? []);

  const save = async () => {
    setSaving(true);
    try {
      await patch({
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
      setBaseline(structuredClone(form));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap={4}>
      <PageHeader
        title="AI Bids Settings"
        description="AI-specific filters and which groups inherit from bid filters."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link to="/settings/client">Client Filters</Link>
          </Button>
        }
      />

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
            <SimpleGrid columns={{ base: 1, sm: 2, lg: 3 }} gap={2.5}>
              {INHERIT.map((opt) => (
                <Checkbox
                  key={opt.id}
                  size="sm"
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

            <SimpleGrid columns={{ base: 1, sm: 3 }} gap={3}>
              <HStack justify="space-between" px={3.5} py={2.5} rounded="md" borderWidth="1px" borderColor="border.muted">
                <Text fontSize="sm">Require payment verified</Text>
                <Switch
                  checked={form.requirePaymentVerified}
                  onCheckedChange={(checked) => setForm({ ...form, requirePaymentVerified: checked })}
                  aria-label="Require payment verified"
                />
              </HStack>
              <HStack justify="space-between" px={3.5} py={2.5} rounded="md" borderWidth="1px" borderColor="border.muted">
                <Text fontSize="sm">Require email verified</Text>
                <Switch
                  checked={form.requireEmailVerified}
                  onCheckedChange={(checked) => setForm({ ...form, requireEmailVerified: checked })}
                  aria-label="Require email verified"
                />
              </HStack>
              <HStack justify="space-between" px={3.5} py={2.5} rounded="md" borderWidth="1px" borderColor="border.muted">
                <Text fontSize="sm">Require deposit made</Text>
                <Switch
                  checked={form.requireDepositMade}
                  onCheckedChange={(checked) => setForm({ ...form, requireDepositMade: checked })}
                  aria-label="Require deposit made"
                />
              </HStack>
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
