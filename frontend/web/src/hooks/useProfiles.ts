import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AiMatchStatus, FreelancerProfile, ProfilesOverview, ProfilesSyncSummary } from "@/api/types";
import { toaster } from "@/components/ui/toaster";

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** The selected account's synced Freelancer profiles, with the actions both profile pages share. */
export function useProfiles() {
  const { accountId } = useAccount();
  // Kept with the account it belongs to, so switching accounts never shows the previous one's profiles while the new ones load.
  const [loaded, setLoaded] = useState<{ accountId: number; data: ProfilesOverview } | null>(null);
  const overview = loaded && loaded.accountId === accountId ? loaded.data : null;
  const setOverview = useCallback(
    (next: ProfilesOverview | null | ((prev: ProfilesOverview | null) => ProfilesOverview | null)) =>
      setLoaded((prev) => {
        if (accountId == null) return null;
        const before = prev && prev.accountId === accountId ? prev.data : null;
        const data = typeof next === "function" ? next(before) : next;
        return data ? { accountId, data } : null;
      }),
    [accountId],
  );
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const { data } = await api<ProfilesOverview>(`/accounts/${accountId}/profiles`);
      setOverview(data);
    } catch (e) {
      toaster.create({ title: message(e, "Could not load profiles"), type: "error" });
    } finally {
      setLoading(false);
    }
  }, [accountId, setOverview]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Refresh Profiles: reads them from Freelancer. Says so when the sub-profiles could not be read. */
  const sync = useCallback(async () => {
    if (accountId == null) return;
    setSyncing(true);
    try {
      const { data } = await api<ProfilesSyncSummary>(`/accounts/${accountId}/profiles/sync`, { method: "POST" });
      if (data.subProfilesError) {
        toaster.create({
          title: "General profile synced; sub-profiles could not be read",
          description: `${data.subProfilesError}. Sub-profiles already stored were left as they were.`,
          type: "warning",
        });
      } else {
        toaster.create({
          title: "Profiles refreshed",
          description: `${data.subProfiles} sub-profile${data.subProfiles === 1 ? "" : "s"}${data.unreadable ? `, ${data.unreadable} could not be read` : ""}`,
          type: "success",
        });
      }
      await load();
    } catch (e) {
      toaster.create({ title: message(e, "Could not refresh profiles"), type: "error" });
    } finally {
      setSyncing(false);
    }
  }, [accountId, load]);

  /** Saves a custom description; `null` goes back to Freelancer's. Returns the updated profile, or null on failure. */
  const saveDescription = useCallback(
    async (profileId: number, description: string | null): Promise<FreelancerProfile | null> => {
      if (accountId == null) return null;
      try {
        const { data } = await api<FreelancerProfile>(`/accounts/${accountId}/profiles/${profileId}/description`, {
          method: "PUT",
          json: { description },
        });
        setOverview((prev) => (prev ? { ...prev, profiles: prev.profiles.map((p) => (p.id === data.id ? data : p)) } : prev));
        toaster.create({ title: description === null ? "Using the Freelancer description" : "Description saved", type: "success" });
        return data;
      } catch (e) {
        toaster.create({ title: message(e, "Could not save the description"), type: "error" });
        return null;
      }
    },
    [accountId, setOverview],
  );

  const setAiMatch = useCallback(
    async (enabled: boolean): Promise<AiMatchStatus | null> => {
      if (accountId == null) return null;
      try {
        const { data } = await api<AiMatchStatus>(`/accounts/${accountId}/profiles/ai-match`, { method: "PUT", json: { enabled } });
        setOverview((prev) => (prev ? { ...prev, aiMatch: data } : prev));
        return data;
      } catch (e) {
        toaster.create({ title: message(e, "Could not change AI project match"), type: "error" });
        return null;
      }
    },
    [accountId, setOverview],
  );

  return { accountId, overview, loading, syncing, load, sync, saveDescription, setAiMatch };
}
