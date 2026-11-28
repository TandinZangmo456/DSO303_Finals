import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, refreshSession, setAccessToken, setSessionListener } from "../api/client";
import type { User } from "../api/types";

interface AuthState {
  user: User | null;
  /** True until we know whether the refresh cookie gives us a session. */
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  setUser: (user: User) => void;
  applySession: (accessToken: string, user: User) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  // On page load, try to resume the session from the httpOnly refresh cookie.
  useEffect(() => {
    setSessionListener((u) => setUserState(u));
    refreshSession()
      .then(setUserState)
      .finally(() => setLoading(false));
  }, []);

  const applySession = useCallback((token: string, u: User) => {
    setAccessToken(token);
    setUserState(u);
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.post<{ accessToken: string; user: User }>("/api/auth/login", { email, password });
      applySession(res.accessToken, res.user);
      return res.user;
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await api.post("/api/auth/logout");
    } finally {
      setAccessToken(null);
      setUserState(null);
      queryClient.clear();
    }
  }, [queryClient]);

  const value = useMemo(
    () => ({ user, loading, login, logout, setUser: setUserState, applySession }),
    [user, loading, login, logout, applySession],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
