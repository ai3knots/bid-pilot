import { useEffect, useState } from "react";
import { api } from "@/api/client";
import type { SkillSet } from "@/api/types";

/** The account's skill sets, for the quick-apply buttons next to every skill picker. Empty while loading or when the call fails: the picker still works without them. */
export function useSkillSets(accountId: number | null): SkillSet[] {
  const [sets, setSets] = useState<{ accountId: number; list: SkillSet[] } | null>(null);

  useEffect(() => {
    if (accountId == null) return;
    let live = true;
    void api<SkillSet[]>(`/accounts/${accountId}/skill-sets?pageSize=100`)
      .then((r) => live && setSets({ accountId, list: r.data }))
      .catch(() => live && setSets({ accountId, list: [] }));
    return () => {
      live = false;
    };
  }, [accountId]);

  return sets !== null && sets.accountId === accountId ? sets.list : [];
}
