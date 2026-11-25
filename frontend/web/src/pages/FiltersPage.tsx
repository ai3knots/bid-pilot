import { Box, Button, Heading, HStack, Input, Stack, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { toaster } from "@/components/ui/toaster";

type Kind = "bid" | "ai";

interface FilterView {
  kind: Kind;
  minFixedUsd: number;
  minHourlyUsd: number;
  excludeCountries: string[];
  excludeLanguages: string[];
  excludeCurrencies: string[];
  excludedKeywords: { keyword: string; scope: string }[];
  inheritFields: string[];
}

export function FiltersPage() {
  const { accountId } = useAccount();
  const [kind, setKind] = useState<Kind>("bid");
  const [form, setForm] = useState<FilterView | null>(null);
  const [keywords, setKeywords] = useState("");

  const load = useCallback(async () => {
    if (accountId == null) return;
    const { data } = await api<FilterView>(`/accounts/${accountId}/filters/${kind}`);
    setForm(data);
    setKeywords((data.excludedKeywords ?? []).map((k) => k.keyword).join("\n"));
  }, [accountId, kind]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const save = async () => {
    if (accountId == null || !form) return;
    try {
      await api(`/accounts/${accountId}/filters/${kind}`, {
        method: "PATCH",
        json: {
          minFixedUsd: form.minFixedUsd,
          minHourlyUsd: form.minHourlyUsd,
          excludedKeywords: keywords
            .split(/\n/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 2)
            .map((keyword) => ({ keyword, scope: "both" as const })),
        },
      });
      toaster.create({ title: "Filters saved", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    }
  };

  if (accountId == null) return <Text>Select an account.</Text>;
  if (!form) return <Text>Loading…</Text>;

  return (
    <Stack gap={4}>
      <HStack justify="space-between">
        <Heading size="md">Filters</Heading>
        <HStack>
          <Button size="sm" variant={kind === "bid" ? "solid" : "outline"} colorPalette="teal" onClick={() => setKind("bid")}>
            Bid filters
          </Button>
          <Button size="sm" variant={kind === "ai" ? "solid" : "outline"} colorPalette="purple" onClick={() => setKind("ai")}>
            AI filters
          </Button>
        </HStack>
      </HStack>
      <Box bg="white" borderWidth="1px" rounded="md" p={4} className="grid gap-3 max-w-xl">
        <label className="text-sm">
          Min fixed budget (USD)
          <Input type="number" mt={1} value={form.minFixedUsd} onChange={(e) => setForm({ ...form, minFixedUsd: Number(e.target.value) })} />
        </label>
        <label className="text-sm">
          Min hourly budget (USD)
          <Input type="number" mt={1} value={form.minHourlyUsd} onChange={(e) => setForm({ ...form, minHourlyUsd: Number(e.target.value) })} />
        </label>
        <label className="text-sm">
          Excluded keywords (one per line)
          <Textarea mt={1} rows={5} value={keywords} onChange={(e) => setKeywords(e.target.value)} />
        </label>
        <Text fontSize="xs" color="fg.muted">
          Excluded countries: {(form.excludeCountries ?? []).join(", ") || "none"} · Languages: {(form.excludeLanguages ?? []).join(", ") || "none"} ·
          Currencies: {(form.excludeCurrencies ?? []).join(", ") || "none"}
        </Text>
        <Button colorPalette="teal" onClick={() => void save()}>
          Save {kind} filters
        </Button>
      </Box>
    </Stack>
  );
}
