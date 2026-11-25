import { Button, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { useFilters } from "@/hooks/useFilters";

interface Row {
  keyword: string;
  scope: "both" | "title" | "description";
}

export function KeywordsPage() {
  const { accountId, form, patch, loading } = useFilters("bid");
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!form) return;
    setRows(
      (form.excludedKeywords ?? []).map((k) => ({
        keyword: k.keyword,
        scope: (k.scope as Row["scope"]) || "both",
      })),
    );
  }, [form]);

  if (accountId == null) return <Text>Select an account.</Text>;
  if (!form) return <Text>Loading…</Text>;

  const update = (i: number, patchRow: Partial<Row>) => {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patchRow } : r)));
  };

  const submit = () => {
    const excludedKeywords = rows
      .map((r) => ({ keyword: r.keyword.trim(), scope: r.scope }))
      .filter((r) => r.keyword.length >= 2);
    setSaving(true);
    void patch({ excludedKeywords }).finally(() => setSaving(false));
  };

  return (
    <SettingsCard
      title="Excluded Keywords"
      onSubmit={submit}
      submitting={saving || loading}
      footerLeft={
        <Button
          className="bp-bulk-btn"
          size="sm"
          onClick={() => setRows((prev) => [...prev, { keyword: "", scope: "both" }])}
        >
          Add Keyword
        </Button>
      }
    >
      <SettingsNotice>BidPilot will not place bids automatically on projects containing any of your excluded keywords.</SettingsNotice>
      <div className="table-responsive">
        <table className="bp-kw-table">
          <thead>
            <tr>
              <th style={{ width: "4rem" }}>No.</th>
              <th>Keyword</th>
              <th style={{ width: "14rem" }}>Scope</th>
              <th style={{ width: "4rem" }} />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4}>
                  <Text color="fg.muted" fontSize="sm">
                    No keywords yet. Click Add Keyword.
                  </Text>
                </td>
              </tr>
            )}
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <input
                    aria-label={`Keyword ${i + 1}`}
                    placeholder="Keyword to exclude"
                    value={r.keyword}
                    onChange={(e) => update(i, { keyword: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    aria-label={`Scope ${i + 1}`}
                    value={r.scope}
                    onChange={(e) => update(i, { scope: e.target.value as Row["scope"] })}
                  >
                    <option value="both">Title and Description</option>
                    <option value="title">Title only</option>
                    <option value="description">Description only</option>
                  </select>
                </td>
                <td>
                  <Button size="xs" variant="ghost" colorPalette="red" onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}>
                    ×
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SettingsCard>
  );
}
