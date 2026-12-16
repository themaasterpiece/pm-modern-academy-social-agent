import { OrgLogo, useOrgName } from "../components/OrgMark";
import { useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { useAuth } from "../lib/auth";
import { Spinner } from "../components/ui";

export function Login() {
  const { me, login, orgMissing } = useAuth();
  const orgName = useOrgName("Social media agent");
  const nav = useNavigate();
  const next = new URLSearchParams(window.location.search).get("next");
  const dest = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (me) return <Navigate to={dest} replace />;
  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-navy-900 via-navy-800 to-navy-700 p-4">
      <form className="card w-full max-w-sm p-6" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError(null);
        try { await login(email, password); nav(dest); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
      }}>
        <div className="mb-5 flex items-center gap-3">
          <OrgLogo className="size-10" />
          <div><div className="font-semibold">{orgName}</div><div className="muted">Social media agent · Sign in</div></div>
        </div>
        <label className="label" htmlFor="email">Email</label>
        <input id="email" className="input mb-3" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label className="label" htmlFor="password">Password</label>
        <input id="password" className="input mb-4" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {orgMissing && <p className="mb-3 rounded bg-amber-50 p-2 text-sm text-amber-900">This web address doesn't belong to any organization. Check the link you were sent.</p>}
        {error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
        <button type="submit" className="btn-primary w-full" disabled={busy}>{busy && <Spinner />} Sign in</button>
        <p className="mt-4 text-xs text-slate-500">This dashboard never asks for your Facebook password. Facebook and Instagram are connected through Meta's official sign-in screen.</p>
      </form>
    </div>
  );
}
