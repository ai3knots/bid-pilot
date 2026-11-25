import { Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { useFilters } from "@/hooks/useFilters";

export function BudgetPage() {
  const { accountId, form, patch, loading } = useFilters("bid");
  const [minFixed, setMinFixed] = useState(30);
  const [minHourly, setMinHourly] = useState(10);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!form) return;
    setMinFixed(form.minFixedUsd);
    setMinHourly(form.minHourlyUsd);
  }, [form]);

  if (accountId == null) return <Text>Select an account.</Text>;
  if (!form) return <Text>Loading…</Text>;

  return (
    <SettingsCard
      title="Project Budget"
      submitting={saving || loading}
      onSubmit={() => {
        setSaving(true);
        void patch({ minFixedUsd: minFixed, minHourlyUsd: minHourly }).finally(() => setSaving(false));
      }}
    >
      <SettingsNotice>
        <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
          <li>You will only see those projects whose minimum budget is equal or greater than your entered values.</li>
          <li>Base currency is USD. For other currencies, budget will be converted as per latest conversion rate.</li>
        </ul>
      </SettingsNotice>
      <div className="bp-settings-form-grid bp-settings-form-grid--2">
        <div className="bp-settings-field">
          <label htmlFor="min-fixed">Min fixed budget (in USD)</label>
          <input
            id="min-fixed"
            aria-label="Min fixed budget"
            type="number"
            min={0}
            value={minFixed}
            onChange={(e) => setMinFixed(Number(e.target.value))}
          />
        </div>
        <div className="bp-settings-field">
          <label htmlFor="min-hourly">Min hourly budget (in USD)</label>
          <input
            id="min-hourly"
            aria-label="Min hourly budget"
            type="number"
            min={0}
            value={minHourly}
            onChange={(e) => setMinHourly(Number(e.target.value))}
          />
        </div>
      </div>
    </SettingsCard>
  );
}
