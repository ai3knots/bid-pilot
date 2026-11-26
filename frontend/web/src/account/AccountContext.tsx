import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "@/api/client";
import type { Account, SetupChecks } from "@/api/types";
import { useAuth } from "@/auth/AuthContext";

interface AccountState {
  accounts: Account[];
  accountId: number | null;
  account: Account | null;
  setup: SetupChecks | null;
  setAccountId: (id: number) => void;
  reload: () => Promise<void>;
}

const AccountContext = createContext<AccountState | null>(null);
/** The remembered account is kept per person, so on a shared browser one person's choice is never tried for another. */
const storageKey = (userId: number | undefined): string => (userId === undefined ? "bp_account_id" : `bp_account_id:${userId}`);
const read = (key: string): number | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? Number(raw) : null;
  } catch {
    return null;
  }
};

export function AccountProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const key = storageKey(user?.id);
  const [accountId, setAccountIdState] = useState<number | null>(() => read(key));
  const [setup, setSetup] = useState<SetupChecks | null>(null);

  const setAccountId = useCallback((id: number) => {
    setAccountIdState(id);
    try {
      localStorage.setItem(key, String(id));
    } catch {
      /* storage can be blocked; the choice then lasts for this visit only */
    }
  }, [key]);

  const reload = useCallback(async () => {
    if (!user) {
      setAccounts([]);
      setSetup(null);
      return;
    }
    const { data } = await api<Account[]>("/accounts");
    setAccounts(data);
    const preferred = data.find((a) => a.id === accountId)?.id ?? data[0]?.id ?? null;
    if (preferred != null && preferred !== accountId) setAccountId(preferred);
    if (preferred != null) {
      try {
        const checks = await api<SetupChecks>(`/accounts/${preferred}/setup-checks`);
        setSetup(checks.data);
      } catch {
        setSetup(null);
      }
    } else {
      setSetup(null);
    }
  }, [user, accountId, setAccountId]);

  useEffect(() => {
    void reload();
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps -- reload when session appears

  useEffect(() => {
    if (!accountId || !user) {
      setSetup(null);
      return;
    }
    void api<SetupChecks>(`/accounts/${accountId}/setup-checks`)
      .then((r) => setSetup(r.data))
      .catch(() => setSetup(null));
  }, [accountId, user]);

  const account = accounts.find((a) => a.id === accountId) ?? null;
  const value = useMemo(
    () => ({ accounts, accountId, account, setup, setAccountId, reload }),
    [accounts, accountId, account, setup, setAccountId, reload],
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount(): AccountState {
  const ctx = useContext(AccountContext);
  if (!ctx) throw new Error("useAccount must be used within AccountProvider");
  return ctx;
}
