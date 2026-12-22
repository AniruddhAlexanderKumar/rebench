import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { apiGet, apiPost } from "../lib/api";
import type { MeResponse } from "../lib/types";
import { roleCan } from "../lib/permissions";

interface AuthState {
  loading: boolean;
  me: MeResponse | null;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: { businessName: string; ownerName: string; email: string; password: string; phone?: string; analyticsOptIn?: boolean }) => Promise<string[]>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await apiGet<MeResponse>("/api/auth/me");
      setMe(data);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = async (email: string, password: string) => {
    await apiPost("/api/auth/login", { email, password });
    await refresh();
  };
  const register = async (payload: { businessName: string; ownerName: string; email: string; password: string; phone?: string; analyticsOptIn?: boolean }) => {
    const result = await apiPost<{ recoveryCodes: string[] }>("/api/auth/register", payload);
    await refresh();
    return result.recoveryCodes;
  };
  const logout = async () => {
    try {
      await apiPost("/api/auth/logout", {});
    } finally {
      setMe(null);
    }
  };
  const can = useCallback((permission: string) => roleCan(me?.user.role, permission), [me]);

  return <Ctx.Provider value={{ loading, me, refresh, login, register, logout, can }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
