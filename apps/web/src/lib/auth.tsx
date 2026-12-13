import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, setCsrf } from "./api";

export interface Me { user: { id: string; email: string; name: string; role: string }; permissions: string[]; csrfToken: string }
interface Ctx { me: Me | null; loading: boolean; login: (email: string, password: string) => Promise<void>; logout: () => Promise<void>; can: (p: string) => boolean }

const AuthCtx = createContext<Ctx>(null as never);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const apply = (m: Me | null) => { setMe(m); setCsrf(m?.csrfToken ?? null); };
  useEffect(() => {
    api.get<Me>("/api/auth/me").then(apply).catch(() => apply(null)).finally(() => setLoading(false));
    const h = () => apply(null);
    window.addEventListener("pmma:unauthorised", h);
    return () => window.removeEventListener("pmma:unauthorised", h);
  }, []);
  const login = useCallback(async (email: string, password: string) => apply(await api.post<Me>("/api/auth/login", { email, password })), []);
  const logout = useCallback(async () => { await api.post("/api/auth/logout").catch(() => undefined); apply(null); }, []);
  const can = useCallback((p: string) => !!me?.permissions.includes(p), [me]);
  return <AuthCtx.Provider value={{ me, loading, login, logout, can }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
