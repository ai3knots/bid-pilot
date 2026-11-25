import { Button, Input, Stack, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/layout/PageHeader";
import { Checkbox } from "@/components/ui/checkbox";
import { SaveBar } from "@/components/ui/save-bar";
import { Surface } from "@/components/ui/surface";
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

  if (accountId == null) return <Text>Select an account.</Text>;
  if (!form) return <Text>Loading…</Text>;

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
    <>
      <PageHeader
        title="AI Bids Settings"
        description="AI-specific filters and which groups inherit from bid filters."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link to="/settings/client">Client Filters</Link>
          </Button>
        }
      />
      <Surface mb={4}>
        <Text fontWeight="600" mb={2}>
          Inherit from bid filters
        </Text>
        <Text fontSize="sm" color="fg.muted" mb={3}>
          Checked groups copy values from Project Filters / Client Filters when AI evaluates a bid.
        </Text>
        <Stack gap={1} mb={4}>
          {INHERIT.map((opt) => (
            <Checkbox
              key={opt.id}
              checked={inherit.has(opt.id)}
              onCheckedChange={(d) => {
                const next = new Set(inherit);
                if (d.checked) next.add(opt.id);
                else next.delete(opt.id);
                setForm({ ...form, inheritFields: [...next] });
              }}
            >
              {opt.label}
            </Checkbox>
          ))}
        </Stack>

        <Text fontWeight="600" mb={2}>
          AI overrides
        </Text>
        <Stack gap={3} maxW="md">
          <label className="text-sm font-medium">
            Min fixed USD
            <Input type="number" mt={1} value={form.minFixedUsd} onChange={(e) => setForm({ ...form, minFixedUsd: Number(e.target.value) })} />
          </label>
          <label className="text-sm font-medium">
            Min hourly USD
            <Input type="number" mt={1} value={form.minHourlyUsd} onChange={(e) => setForm({ ...form, minHourlyUsd: Number(e.target.value) })} />
          </label>
          <label className="text-sm font-medium">
            Min client reviews (when reported)
            <Input
              type="number"
              mt={1}
              value={form.minClientReviews ?? 0}
              onChange={(e) => setForm({ ...form, minClientReviews: Number(e.target.value) })}
            />
          </label>
          <label className="text-sm font-medium">
            Min rating (null = off)
            <Input
              type="number"
              mt={1}
              step={0.1}
              value={form.minRating ?? ""}
              onChange={(e) =>
                setForm({
                  ...form,
                  minRating: e.target.value === "" ? null : Number(e.target.value),
                  allowUnratedClients: e.target.value === "" || Number(e.target.value) <= 0,
                })
              }
            />
          </label>
          <Checkbox
            checked={form.requirePaymentVerified}
            onCheckedChange={(d) => setForm({ ...form, requirePaymentVerified: !!d.checked })}
          >
            Require payment verified
          </Checkbox>
          <Checkbox checked={form.requireEmailVerified} onCheckedChange={(d) => setForm({ ...form, requireEmailVerified: !!d.checked })}>
            Require email verified
          </Checkbox>
          <Checkbox checked={form.requireDepositMade} onCheckedChange={(d) => setForm({ ...form, requireDepositMade: !!d.checked })}>
            Require deposit made
          </Checkbox>
        </Stack>

        <SaveBar
          dirty={dirty}
          loading={saving || loading}
          onSave={() => void save()}
          onReset={() => {
            if (baseline) setForm(structuredClone(baseline));
            else void load();
          }}
        />
      </Surface>
    </>
  );
}
