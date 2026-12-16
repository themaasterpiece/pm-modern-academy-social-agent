import { useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, Circle, Palette, Sparkles, Smartphone } from "lucide-react";
import { Facebook as Fb } from "../components/BrandIcons";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Card, Loading } from "../components/ui";
import { MetaSetupGuide } from "../components/MetaSetupGuide";
import { OrgLogo, useOrgName } from "../components/OrgMark";

/** First sign-in: what to set up, in order. Shown after accepting an invite; reachable any time at /<org>/welcome. */
export function Welcome() {
  const { can } = useAuth();
  const name = useOrgName();
  const school = useApi<any>("/api/school");
  const meta = useApi<any>("/api/meta/status");
  const allowance = useApi<any>("/api/providers/allowance");
  const providers = useApi<any[]>("/api/providers");
  const [guide, setGuide] = useState(false);
  const { run } = useAction();
  if (!school.data || !meta.data) return <Loading />;
  const connect = () => run(async () => { const { url } = await api.get("/api/meta/oauth/start"); window.location.href = url; });
  const profileDone = !!(school.data.phone && school.data.city);
  const fbDone = meta.data.accounts.some((a: any) => a.platform === "FACEBOOK" && a.status === "CONNECTED");
  const igDone = meta.data.accounts.some((a: any) => a.platform === "INSTAGRAM" && a.status === "CONNECTED");
  const ownKeys = (providers.data ?? []).filter((p) => !p.platform && p.hasKey).length;
  const Step = ({ ok, icon: Icon, title, children }: any) => (
    <div className="flex gap-3 rounded-lg border border-slate-200 p-4">
      {ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 size-5 shrink-0 text-slate-400" />}
      <div className="flex-1"><div className="mb-1 flex items-center gap-2 font-medium"><Icon className="size-4 text-navy-700" />{title}</div><div className="text-sm text-slate-600">{children}</div></div>
    </div>
  );
  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <div className="flex items-center gap-3"><OrgLogo className="size-12" /><div><h1 className="text-xl font-semibold">Welcome, {name}</h1><p className="muted">Four steps to your first post. Nothing is posted without your approval.</p></div></div>
      <Card>
        <div className="space-y-3">
          <Step ok={profileDone} icon={Palette} title="1. School details and logo">
            Add your phone, WhatsApp, address and logo in the <Link className="underline" to="/brand">Brand Kit</Link>. Every post shows them, and the logo appears in this browser tab. Posts never invent phone numbers, fees or dates.
          </Step>
          <Step ok={fbDone && igDone} icon={Fb} title="2. Facebook Page and Instagram">
            {fbDone ? <>Connected{igDone ? " (Facebook and Instagram)" : " (Facebook only; link Instagram to the Page and reconnect)"}. <Link className="underline" to="/integrations/facebook">Manage</Link></> : <>
              <p className="mb-2">Connect your school's Facebook Page and the Instagram account linked to it. You sign in on Meta's own screen; this site never sees your Facebook password.</p>
              <div className="flex flex-wrap gap-2">
                {can("integrations:manage") && <button className="btn-primary" disabled={!meta.data.configured} onClick={connect}>I have a Page: Connect with Facebook</button>}
                <button className="btn-secondary" onClick={() => setGuide(true)}>No Page yet? Show me how, step by step</button>
              </div>
            </>}
          </Step>
          <Step ok={true} icon={Sparkles} title="3. AI writing and pictures">
            Free AI is already switched on for you{allowance.data?.limit != null ? ` (${allowance.data.limit} AI calls a day; ${allowance.data.used} used today)` : ""}.
            {ownKeys ? ` You also added ${ownKeys} key(s) of your own.` : " For more, add your own free keys (for example Google Gemini) in "}{!ownKeys && <Link className="underline" to="/settings">Settings → AI providers</Link>}{!ownKeys && "."}
          </Step>
          <Step ok={false} icon={Smartphone} title="4. Approve posts from your phone">
            Open <Link className="underline" to="/m">the phone approval page</Link> on your phone, sign in, tap "Turn on alerts" and add it to your home screen. Each day's posts arrive together for approval.
          </Step>
        </div>
      </Card>
      <div className="text-right"><Link className="btn-primary" to="/">Go to the dashboard</Link></div>
      <MetaSetupGuide open={guide} onClose={() => setGuide(false)} onConnect={connect} canConnect={can("integrations:manage") && meta.data.configured} />
    </div>
  );
}
