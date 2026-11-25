import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError } from "@/api/client";
import type { User } from "@/api/types";

type LoginResult =
  | { twoFactorRequired: true; challengeId: string }
  | { twoFactorRequired: false; user: User };

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string, rememberMe: boolean) => Promise<LoginResult>;
  verify2fa: (challengeId: string, code: string) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { data } = await api<{ user: User }>("/auth/me");
      setUser(data.user);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUser(null);
      else setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string, rememberMe: boolean) => {
    const { data } = await api<LoginResult>("/auth/login", { method: "POST", json: { email, password, rememberMe } });
    if ("twoFactorRequired" in data && data.twoFactorRequired) return data;
    if ("user" in data) setUser(data.user);
    return data;
  }, []);

  const verify2fa = useCallback(async (challengeId: string, code: string) => {
    const { data } = await api<{ user: User }>("/auth/2fa/verify", { method: "POST", json: { challengeId, code } });
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST", json: {} });
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, verify2fa, logout, refresh, setUser }),
    [user, loading, login, verify2fa, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
