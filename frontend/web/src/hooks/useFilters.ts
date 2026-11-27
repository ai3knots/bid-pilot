import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { toaster } from "@/components/ui/toaster";

export type FilterKind = "bid" | "ai";

export interface FilterView {
  kind: FilterKind;
  includeCountries: string[];
  excludeCountries: string[];
  requirePaymentVerified: boolean;
  requireEmailVerified: boolean;
  requireDepositMade: boolean;
  requireIdentityVerified: boolean;
  minRating: number | null;
  ratingWindow: "entire_history" | "last12months" | "last3months";
  allowUnratedClients: boolean;
  minFixedUsd: number;
  minHourlyUsd: number;
  minMatchingSkills: number;
  minMatchRatio: number;
  excludeLanguages: string[];
  excludeCurrencies: string[];
  excludedKeywords: { keyword: string; scope: string }[];
  blockedClientUsernames: string[];
  minClientReviews: number;
  inheritFields: string[];
}

export function useFilters(kind: FilterKind = "bid") {
  const { accountId } = useAccount();
  const [form, setForm] = useState<FilterView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) {
      setForm(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data } = await api<FilterView>(`/accounts/${accountId}/filters/${kind}`);
      setForm(data);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Failed to load filters";
      setError(msg);
      toaster.create({ title: msg, type: "error" });
    } finally {
      setLoading(false);
    }
  }, [accountId, kind]);

  useEffect(() => {
    setForm(null);
    void load();
  }, [load]);

  const patch = async (body: Record<string, unknown>): Promise<FilterView | null> => {
    if (accountId == null) return null;
    try {
      const { data } = await api<FilterView>(`/accounts/${accountId}/filters/${kind}`, {
        method: "PATCH",
        json: body,
      });
      setForm(data);
      toaster.create({ title: "Saved", type: "success" });
      return data;
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
      return null;
    }
  };

  return { accountId, form, setForm, loading, error, load, patch };
}
