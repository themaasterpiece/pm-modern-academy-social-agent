import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api } from "../lib/api";
import { useAuth, type Me } from "../lib/auth";
import { Loading, Spinner } from "../components/ui";
import { OrgLogo } from "../components/OrgMark";

/** /<org>/invite/<token>: the person the platform administrator invited creates their sign-in here. */
export function Invite() {
  const { token = "" } = useParams();
  const { setMe } = useAuth();
  const nav = useNavigate();
  const [info, setInfo] = useState<any>(null);
  const [f, setF] = useState({ name: "", email: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/api/org/invites/${token}`).then((i) => { setInfo(i); if (i.email) setF((x) => ({ ...x, email: i.email })); }).catch(() => setInfo({ valid: false }));
  }, [token]);
  if (!info) return <Loading />;
  const newAccount = !info.hasAccount;
  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-navy-900 via-navy-800 to-navy-700 p-4">
      <form className="card w-full max-w-md p-6" onSubmit={async (e) => {
        e.preventDefault(); setError(null);
        if (newAccount && f.password !== f.confirm) { setError("The two passwords are different"); return; }
        setBusy(true);
        try {
          await api.post(`/api/org/invites/${token}/accept`, { name: f.name || undefined, email: f.email, password: f.password });
          setMe(await api.get<Me>("/api/auth/me"));
          nav("/welcome", { replace: true });
        } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
      }}>
        <div className="mb-5 flex items-center gap-3">
          <OrgLogo className="size-10" />
          <div><div className="font-semibold">{info.org?.name ?? "Invitation"}</div><div className="muted">Social media agent · Create your sign-in</div></div>
        </div>
        {!info.valid ? (
          <p className="text-sm text-slate-700">This invite link has expired or was already used. Ask the person who sent it for a new link. If you already created your account, <a className="underline" href="login">sign in here</a>.</p>
        ) : (
          <>
            <p className="mb-4 text-sm text-slate-600">You're invited as the <b>{String(info.role).toLowerCase()}</b> of {info.org.name}. {newAccount ? "Choose a password you don't use anywhere else." : "This email already has an account. Enter its password to join."}</p>
            {newAccount && <><label className="label" htmlFor="name">Your name</label>
              <input id="name" className="input mb-3" required autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></>}
            <label className="label" htmlFor="email">Email</label>
            <input id="email" className="input mb-3" type="email" required autoComplete="username" readOnly={!!info.email} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            <label className="label" htmlFor="password">Password</label>
            <input id="password" className="input mb-3" type="password" required autoComplete={newAccount ? "new-password" : "current-password"} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            {newAccount && <><label className="label" htmlFor="confirm">Password again</label>
              <input id="confirm" className="input mb-1" type="password" required autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />
              <p className="mb-3 text-xs text-slate-500">At least 12 characters.</p></>}
            {error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
            <button type="submit" className="btn-primary w-full" disabled={busy}>{busy && <Spinner />} {newAccount ? "Create my account" : "Join"}</button>
          </>
        )}
        <p className="mt-4 text-xs text-slate-500">This dashboard never asks for your Facebook password. Facebook and Instagram are connected later through Meta's official sign-in screen.</p>
      </form>
    </div>
  );
}
