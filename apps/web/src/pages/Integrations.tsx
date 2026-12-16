import { useEffect, useState } from "react";
import { MetaSetupGuide } from "../components/MetaSetupGuide";
import { useParams, useSearchParams } from "react-router";
import { Link2, RefreshCw, Unplug, ShieldCheck, AlertTriangle, CheckCircle2 } from "lucide-react";
import { Facebook, Instagram } from "../components/BrandIcons";
import { api } from "../lib/api";
import { useAction, useApi, toast } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst, fmtNum } from "../lib/format";
import { PageHeader, Card, Loading, StatusBadge, Badge, Empty } from "../components/ui";

export function Integrations() {
  const { platform = "facebook" } = useParams();
  const P = platform.toUpperCase() as "FACEBOOK" | "INSTAGRAM";
  const [sp, setSp] = useSearchParams();
  const q = useApi<any>("/api/meta/status");
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [guide, setGuide] = useState(false);
  useEffect(() => {
    if (sp.get("connected")) { toast(`Connected ${sp.get("connected")} account(s)`, "success"); setSp({}, { replace: true }); }
    if (sp.get("error")) { toast(`Facebook sign-in failed: ${sp.get("error")}`, "error"); setSp({}, { replace: true }); }
  }, []);
  if (!q.data) return <Loading />;
  const s = q.data;
  const accounts = s.accounts.filter((a: any) => a.platform === P);
  const Icon = P === "FACEBOOK" ? Facebook : Instagram;
  const connect = () => run(async () => { const { url } = await api.get("/api/meta/oauth/start"); window.location.href = url; });
  const pageTok = (a: any) => a.tokens.find((t: any) => t.kind === "page") ?? a.tokens[0];

  return (
    <div className="space-y-5">
      <MetaSetupGuide open={guide} onClose={() => setGuide(false)} onConnect={connect} canConnect={can("integrations:manage") && s.configured} />
      <PageHeader title={`${P === "FACEBOOK" ? "Facebook" : "Instagram"} Integration`}
        subtitle={P === "FACEBOOK" ? "Connect the school's Facebook Page through Meta's official sign-in. Your Facebook password is never entered here." : "Instagram is connected through the Facebook Page it is linked to (Instagram Professional account required)."}
        actions={can("integrations:manage") && <>
          {accounts.length > 0 && <button className="btn-secondary" disabled={busy} onClick={() => run(async () => { await api.post("/api/meta/check"); q.reload(); }, "Connection checked")}><RefreshCw className="size-4" /> Check connection</button>}
          <button className="btn-primary" disabled={busy || !s.configured} onClick={connect} data-testid="connect-meta"><Link2 className="size-4" /> {accounts.length ? "Reconnect" : "Connect"} with Facebook</button>
        </>} />

      {s.mode === "sandbox" && (
        <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900">
          <strong>Sandbox mode.</strong> Everything here talks to a built-in test server that behaves like Meta's API. Nothing reaches the school's real Page or Instagram. To go live, set <code>META_MODE=live</code>, <code>META_APP_ID</code> and <code>META_APP_SECRET</code> in the server's <code>.env</code> (see docs/META_SETUP.md), restart, and connect again.
        </div>
      )}
      {s.mode === "live" && !s.configured && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">META_APP_ID and META_APP_SECRET are not set on the server. See docs/META_SETUP.md.</div>}
      {!s.publicUrlIsHttps && s.mode === "live" && <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="size-4 shrink-0" /> PUBLIC_BASE_URL is {s.publicBaseUrl}. Instagram can only fetch images and videos from a public HTTPS address, so set it to the Cloudflare tunnel hostname.</div>}

      <Card title="Connected account">
        {!accounts.length ? <Empty><Icon className="mx-auto mb-2 size-6 text-slate-400" />Not connected. Click “Connect with Facebook” and choose your school’s Page{P === "INSTAGRAM" ? " that the Instagram account is linked to" : ""}.
          <div className="mt-3"><button className="btn-secondary" onClick={() => setGuide(true)}>No Facebook Page or Instagram business account yet? Show me how</button></div></Empty> : (
          <div className="space-y-3">{accounts.map((a: any) => {
            const t = pageTok(a);
            return (
              <div key={a.id} className={`flex flex-wrap items-center gap-4 rounded-lg border p-3 ${a.active ? "border-navy-100 bg-navy-50/40" : "border-slate-200"}`} data-testid="account-row">
                {a.pictureUrl ? <img src={a.pictureUrl} alt="" className="size-12 rounded-full" /> : <div className="flex size-12 items-center justify-center rounded-full bg-slate-100"><Icon className="size-5 text-slate-500" /></div>}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">{a.name}{a.username && <span className="text-sm text-slate-500">@{a.username}</span>}<StatusBadge status={a.status} />{a.active && <Badge className="bg-navy-100 text-navy-800">used for publishing</Badge>}</div>
                  <div className="mt-0.5 text-xs text-slate-500">ID {a.externalId} · {fmtNum(a.followers)} followers · token {t?.expiresAt ? `expires ${fmtIst(t.expiresAt)}` : "does not expire"} · last checked {fmtIst(a.lastHealthCheckAt)}</div>
                  {a.lastHealthMessage && <div className="mt-0.5 text-xs text-slate-600">{a.lastHealthMessage}</div>}
                  {a.missingScopes?.length > 0 && <div className="mt-1 text-xs text-orange-700">Missing permissions: {a.missingScopes.join(", ")}. Reconnect and allow them.</div>}
                </div>
                {can("integrations:manage") && !a.active && <button className="btn-secondary text-xs" onClick={() => run(async () => { await api.post(`/api/meta/accounts/${a.id}/activate`); q.reload(); }, "This account will be used for publishing")}>Use this account</button>}
              </div>
            );
          })}
            {can("integrations:manage") && <button className="btn-ghost text-red-700" disabled={busy} onClick={() => run(async () => { await api.post("/api/meta/disconnect", { platform: P }); q.reload(); }, "Disconnected. Scheduled posts will wait until you reconnect.")}><Unplug className="size-4" /> Disconnect {P === "FACEBOOK" ? "Facebook" : "Instagram"}</button>}
          </div>
        )}
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Permissions requested">
          <ul className="space-y-1 text-sm">{s.requiredScopes.map((sc: string) => {
            const granted = accounts.some((a: any) => a.grantedScopes?.includes(sc));
            return <li key={sc} className="flex items-center gap-2">{granted ? <CheckCircle2 className="size-4 text-emerald-600" /> : <span className="size-4 rounded-full border border-slate-300" />}<code className="text-xs">{sc}</code></li>;
          })}</ul>
        </Card>
        <Card title="API health">
          <dl className="grid grid-cols-[10rem_1fr] gap-y-1.5 text-sm">
            <dt className="text-slate-500">Mode</dt><dd>{s.mode}</dd>
            <dt className="text-slate-500">Graph API version</dt><dd>{s.graphVersion}</dd>
            <dt className="text-slate-500">OAuth redirect URI</dt><dd className="break-all font-mono text-xs">{s.redirectUri}</dd>
            <dt className="text-slate-500">Public media URL</dt><dd className="break-all font-mono text-xs">{s.publicBaseUrl} {s.publicUrlIsHttps ? <ShieldCheck className="inline size-4 text-emerald-600" /> : null}</dd>
            {P === "INSTAGRAM" && <><dt className="text-slate-500">Publishing quota (24 h)</dt><dd>{s.instagramQuota ? `${s.instagramQuota.used} of ${s.instagramQuota.total} posts used` : "—"}</dd></>}
            <dt className="text-slate-500">User token</dt><dd>{s.userToken ? `expires ${fmtIst(s.userToken.expiresAt)}` : "—"}</dd>
          </dl>
        </Card>
      </div>
    </div>
  );
}
