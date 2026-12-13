import { useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, Info, OctagonAlert, Cpu, Activity } from "lucide-react";
import { Facebook, Instagram } from "../components/BrandIcons";
import { useApi } from "../lib/hooks";
import { fmtIst, fmtTime, fmtNum, fmtUsd, fmtPct } from "../lib/format";
import { FORMAT_LABEL, PLATFORM_LABEL } from "../lib/labels";
import { Card, PageHeader, Stat, StatusBadge, CategoryBadge, Loading, ErrorBox, Empty } from "../components/ui";
import { PostDrawer } from "../components/PostDrawer";
import { Bars } from "../components/Charts";

export function Dashboard() {
  const d = useApi<any>("/api/dashboard", { refreshMs: 30_000 });
  const recent = useApi<any>("/api/posts?status=PUBLISHED,PARTIALLY_PUBLISHED&take=6");
  const [since] = useState(() => new Date().toISOString());
  const upcoming = useApi<any>(`/api/posts?status=SCHEDULED,APPROVED,PENDING_APPROVAL,GENERATING,DRAFT&from=${since}&take=8`, { refreshMs: 60_000 });
  const analytics = useApi<any>("/api/analytics/overview?days=30");
  const comp = useApi<any>("/api/competitors/summary");
  const [open, setOpen] = useState<string | null>(null);
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <Loading />;
  const x = d.data;
  const reloadAll = () => { d.reload(); recent.reload(); upcoming.reload(); };
  const acc = (p: string) => x.accounts.find((a: any) => a.platform === p);
  return (
    <div className="space-y-5">
      <PageHeader title="Dashboard" subtitle={`Today, ${fmtIst(x.now, { weekday: "long", day: "numeric", month: "long" })} · all times IST`} />

      {x.alerts.length > 0 && (
        <div className="space-y-2" data-testid="alerts">
          {x.alerts.map((a: any, i: number) => (
            <Link key={i} to={a.link ?? "#"} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${a.severity === "critical" ? "border-red-200 bg-red-50 text-red-900" : a.severity === "warning" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900"}`}>
              {a.severity === "critical" ? <OctagonAlert className="size-4" /> : a.severity === "warning" ? <AlertTriangle className="size-4" /> : <Info className="size-4" />} {a.message}
            </Link>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Stat label="Today" value={x.today.length} sub="posts scheduled" />
        <Stat label="Next 7 days" value={x.counts.upcoming7d} sub="upcoming" />
        <Stat label="Awaiting approval" value={x.counts.pendingApproval} tone={x.counts.pendingApproval ? "warn" : "default"} />
        <Stat label="Published (7d)" value={x.counts.published7d} tone="good" />
        <Stat label="Failed (7d)" value={x.counts.failed7d} tone={x.counts.failed7d ? "bad" : "default"} />
        <Stat label="Enquiries" value={x.counts.enquiriesThisMonth} sub="this month" />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card title="Today's posts" className="xl:col-span-2">
          {!x.today.length ? <Empty>Nothing scheduled today.</Empty> : (
            <ul className="divide-y divide-slate-100">{x.today.map((p: any) => (
              <li key={p.id}><button className="flex w-full items-center gap-3 py-2 text-left hover:bg-slate-50" onClick={() => setOpen(p.id)}>
                <span className="w-16 text-sm font-medium tabular-nums">{fmtTime(p.scheduledAt)}</span>
                <span className="flex-1 truncate text-sm">{p.title}</span>
                <span className="hidden text-xs text-slate-500 sm:inline">{FORMAT_LABEL[p.format]} · {p.platforms.map((pl: string) => PLATFORM_LABEL[pl]).join(" + ")}</span>
                <StatusBadge status={p.status} />
              </button></li>
            ))}</ul>
          )}
        </Card>
        <Card title="Connections & system">
          <ul className="space-y-2.5 text-sm">
            {[["FACEBOOK", Facebook, "/integrations/facebook"], ["INSTAGRAM", Instagram, "/integrations/instagram"]].map(([p, Icon, to]: any) => {
              const a = acc(p);
              return <li key={p}><Link to={to} className="flex items-center gap-2"><Icon className="size-4 text-slate-500" /> <span className="flex-1">{PLATFORM_LABEL[p]}{a ? `: ${a.name}` : ""}</span><StatusBadge status={a?.status ?? "NOT_CONNECTED"} /></Link></li>;
            })}
            <li className="flex items-center gap-2"><Activity className="size-4 text-slate-500" /><span className="flex-1">Background worker</span>{x.worker.alive ? <StatusBadge status="CONNECTED" /> : <StatusBadge status="ERROR" />}</li>
            <li className="flex items-center gap-2"><Cpu className="size-4 text-slate-500" /><span className="flex-1">AI this month</span><span className="tabular-nums">{fmtUsd(x.ai.monthCostUsd)} · {fmtNum(x.ai.monthCalls)} calls</span></li>
          </ul>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card title="Upcoming posts" actions={<Link to="/calendar" className="text-xs text-navy-700 underline">Calendar</Link>}>
          {!upcoming.data?.items?.length ? <Empty>No upcoming posts. Plan the calendar from Content Calendar.</Empty> : (
            <ul className="space-y-2">{upcoming.data.items.map((p: any) => (
              <li key={p.id}><button className="flex w-full items-center gap-2 text-left text-sm" onClick={() => setOpen(p.id)}>
                <span className="w-28 shrink-0 text-xs text-slate-500">{fmtIst(p.scheduledAt, { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })}</span>
                <span className="flex-1 truncate">{p.title}</span><StatusBadge status={p.status} />
              </button></li>
            ))}</ul>
          )}
        </Card>
        <Card title="Recently published">
          {!recent.data?.items?.length ? <Empty>Nothing published yet.</Empty> : (
            <ul className="grid grid-cols-3 gap-2">{recent.data.items.map((p: any) => {
              const m = p.media.find((x: any) => x.role === "cover") ?? p.media[0];
              return <li key={p.id}><button className="block w-full" onClick={() => setOpen(p.id)} title={p.title}>
                {m && (m.media.mimeType.startsWith("video") ? <video src={m.media.url} className="aspect-square w-full rounded-lg object-cover" muted /> : <img src={m.media.url} alt={p.title} className="aspect-square w-full rounded-lg object-cover" />)}
              </button></li>;
            })}</ul>
          )}
        </Card>
        <Card title="Last 30 days" actions={<Link to="/analytics" className="text-xs text-navy-700 underline">Analytics</Link>}>
          {analytics.data ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div><div className="text-lg font-semibold tabular-nums">{fmtNum(analytics.data.totals.reach)}</div><div className="text-xs text-slate-500">reach</div></div>
                <div><div className="text-lg font-semibold tabular-nums">{fmtPct(analytics.data.totals.avgEngagementRate)}</div><div className="text-xs text-slate-500">engagement</div></div>
                <div><div className="text-lg font-semibold tabular-nums">{fmtNum(analytics.data.enquiries.total)}</div><div className="text-xs text-slate-500">enquiries</div></div>
              </div>
              <Bars data={analytics.data.byCategory.map((c: any) => ({ label: c.key, value: c.avgEngagementRate }))} format={(v) => fmtPct(v)} labelMap="category" />
            </div>
          ) : <Loading />}
        </Card>
      </div>

      <Card title="Competitor intelligence" actions={<Link to="/competitors" className="text-xs text-navy-700 underline">Open</Link>}>
        {comp.data ? (
          <div className="grid gap-4 text-sm md:grid-cols-3">
            <div><div className="label">Tracked schools</div><div className="text-2xl font-semibold">{comp.data.tracked}</div><div className="text-xs text-slate-500">{comp.data.withWebsite} with websites · {comp.data.withInstagram} on Instagram</div></div>
            <div><div className="label">Common themes</div><ul className="list-disc pl-4">{comp.data.topThemes.slice(0, 5).map((t: any) => <li key={t.theme}>{t.theme} <span className="text-slate-400">({t.schools})</span></li>)}</ul></div>
            <div><div className="label">Opportunities</div><ul className="list-disc pl-4">{comp.data.opportunities.slice(0, 4).map((t: string) => <li key={t}>{t}</li>)}</ul></div>
          </div>
        ) : <Loading />}
      </Card>

      <PostDrawer id={open} onClose={() => setOpen(null)} onChanged={reloadAll} />
    </div>
  );
}
