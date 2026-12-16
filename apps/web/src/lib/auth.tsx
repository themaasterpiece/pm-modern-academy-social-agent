import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, setCsrf } from "./api";
import { applyBranding, ORG, type Branding } from "./org";

export interface OrgRef { slug: string; name: string }
export interface Me {
  user: { id: string; email: string; name: string; role: string; isSuperAdmin?: boolean };
  org?: { id: string; slug: string; name: string; status: string; expiresAt?: string | null; expired?: boolean; daysLeft?: number | null } | null;
  orgs?: OrgRef[];
  permissions: string[];
  csrfToken: string;
}
interface Ctx {
  me: Me | null; loading: boolean; branding: Branding | null; orgMissing: boolean;
  login: (email: string, password: string) => Promise<void>; logout: () => Promise<void>; can: (p: string) => boolean;
  setMe: (m: Me | null) => void; reloadBranding: () => void;
}

const AuthCtx = createContext<Ctx>(null as never);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMeState] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [branding, setBranding] = useState<Branding | null>(null);
  const [orgMissing, setOrgMissing] = useState(false);
  const apply = useCallback((m: Me | null) => { setMeState(m); setCsrf(m?.csrfToken ?? null); }, []);
  const reloadBranding = useCallback(() => {
    if (!ORG) { applyBranding(null); return; }
    api.get<Branding>("/api/org/branding").then((b) => { setBranding(b); applyBranding(b); }).catch((e) => { if (e?.status === 404) setOrgMissing(true); });
  }, []);
  useEffect(() => {
    reloadBranding();
    api.get<Me>("/api/auth/me").then(apply).catch(() => apply(null)).finally(() => setLoading(false));
    const h = () => apply(null);
    window.addEventListener("pmma:unauthorised", h);
    return () => window.removeEventListener("pmma:unauthorised", h);
  }, [apply, reloadBranding]);
  const login = useCallback(async (email: string, password: string) => {
    await api.post<Me>("/api/auth/login", { email, password });
    apply(await api.get<Me>("/api/auth/me"));
  }, [apply]);
  const logout = useCallback(async () => { await api.post("/api/auth/logout").catch(() => undefined); apply(null); }, [apply]);
  const can = useCallback((p: string) => !!me?.permissions.includes(p), [me]);
  return <AuthCtx.Provider value={{ me, loading, branding, orgMissing, login, logout, can, setMe: apply, reloadBranding }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
