import { useState } from "react";
import { RefreshCw, Brain } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtNum, fmtPct, fmtDate } from "../lib/format";
import { CATEGORY_LABEL, FORMAT_LABEL, PLATFORM_LABEL } from "../lib/labels";
import { PageHeader, Card, Stat, Loading, Empty } from "../components/ui";
import { Bars, Line } from "../components/Charts";

export function Analytics() {
  const [days, setDays] = useState(30);
  const q = useApi<any>(`/api/analytics/overview?days=${days}`);
  const ins = useApi<any[]>("/api/analytics/insights");
  const { can } = useAuth();
  const { busy, run } = useAction();
  const d = q.data;
  const Table = ({ rows }: { rows: any[] }) => (
    <table className="table"><thead><tr><th>Post</th><th>Platform</th><th>Category</th><th className="text-right">Reach</th><th className="text-right">Engagement</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}><td className="max-w-56 truncate">{r.title}</td><td>{PLATFORM_LABEL[r.platform]}</td><td>{CATEGORY_LABEL[r.category] ?? "—"}</td><td className="text-right tabular-nums">{fmtNum(r.reach)}</td><td className="text-right tabular-nums">{fmtPct(r.engagementRate)}</td></tr>)}
        {!rows.length && <tr><td colSpan={5} className="text-slate-500">No measured posts yet.</td></tr>}</tbody></table>
  );
  return (
    <div className="space-y-5">
      <PageHeader title="Analytics" subtitle="Engagement rate = interactions ÷ reach. The agent optimises for parent trust and enquiries, not just likes. History is never deleted."
        actions={<>
          <select className="input w-auto" value={days} onChange={(e) => setDays(+e.target.value)} aria-label="Period"><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last 12 months</option></select>
          {can("settings:edit") && <button className="btn-secondary" disabled={busy} onClick={() => run(() => api.post("/api/analytics/ingest"), "Fetching the latest numbers from Meta")}><RefreshCw className="size-4" /> Refresh data</button>}
          {can("settings:edit") && <button className="btn-secondary" disabled={busy} onClick={() => run(() => api.post("/api/analytics/review"), "Weekly review started")}><Brain className="size-4" /> Run weekly review</button>}
        </>} />
      {!d ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
            <Stat label="Published" value={fmtNum(d.publishedCount)} /><Stat label="Scheduled" value={fmtNum(d.statusCounts.SCHEDULED ?? 0)} /><Stat label="Failed" value={fmtNum(d.failedCount)} tone={d.failedCount ? "bad" : "default"} />
            <Stat label="Reach" value={fmtNum(d.totals.reach)} /><Stat label="Engagement" value={fmtPct(d.totals.avgEngagementRate)} /><Stat label="Saves + shares" value={fmtNum(d.totals.saves + d.totals.shares)} />
            <Stat label="Reel views" value={fmtNum(d.totals.views)} /><Stat label="Link clicks" value={fmtNum(d.totals.websiteClicks)} />
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Follower growth">
              <div className="space-y-4">{["FACEBOOK", "INSTAGRAM"].map((p) => <div key={p}><div className="label">{PLATFORM_LABEL[p]}</div><Line points={d.followers[p].map((x: any) => ({ x: x.date, y: x.followers }))} format={fmtNum} color={p === "FACEBOOK" ? "#1877F2" : "#C13584"} /></div>)}</div>
            </Card>
            <Card title="Admission enquiries">
              <div className="mb-3 grid grid-cols-4 gap-2 text-center text-sm">
                <div><div className="text-xl font-semibold">{d.enquiries.total}</div><div className="text-xs text-slate-500">enquiries</div></div>
                <div><div className="text-xl font-semibold">{d.enquiries.fromSocial}</div><div className="text-xs text-slate-500">from social</div></div>
                <div><div className="text-xl font-semibold">{d.enquiries.visitsBooked}</div><div className="text-xs text-slate-500">visits booked</div></div>
                <div><div className="text-xl font-semibold">{d.enquiries.converted}</div><div className="text-xs text-slate-500">admissions{d.enquiries.total ? ` (${fmtPct(d.enquiries.converted / d.enquiries.total, 0)})` : ""}</div></div>
              </div>
              <Line points={d.enquiries.byDay.map((x: any) => ({ x: x.date, y: x.count }))} />
              <div className="mt-3"><Bars data={d.enquiries.bySource.map((x: any) => ({ label: x.source, value: x.count }))} color="bg-saffron-500" /></div>
            </Card>
          </div>
          <div className="grid gap-5 lg:grid-cols-3">
            <Card title="By content category"><Bars data={d.byCategory.map((c: any) => ({ label: c.key, value: c.avgEngagementRate, sub: `${c.posts} posts` }))} format={(v) => fmtPct(v)} labelMap="category" /></Card>
            <Card title="By format"><Bars data={d.byFormat.map((c: any) => ({ label: c.key, value: c.avgEngagementRate, sub: `${c.posts} posts` }))} format={(v) => fmtPct(v)} labelMap="format" /></Card>
            <Card title="By posting time (IST)"><Bars data={d.byTime.map((c: any) => ({ label: c.key, value: c.avgEngagementRate, sub: `${c.posts} posts` }))} format={(v) => fmtPct(v)} /></Card>
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Platform comparison"><Bars data={d.byPlatform.map((c: any) => ({ label: c.key, value: c.reach, sub: fmtPct(c.avgEngagementRate) }))} format={fmtNum} labelMap="platform" /></Card>
            <Card title="Reels: average watch time">{d.reels.length ? <Bars data={d.reels.map((r: any) => ({ label: r.title, value: (r.avgWatchTimeMs ?? 0) / 1000, sub: `${fmtNum(r.views)} views` }))} format={(v) => `${v.toFixed(1)}s`} /> : <p className="muted">No Reels measured yet.</p>}</Card>
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Best performing" pad={false}><Table rows={d.best} /></Card>
            <Card title="Needs improvement" pad={false}><Table rows={d.worst} /></Card>
          </div>
        </>
      )}
      <Card title="Weekly AI reviews">
        {!ins.data ? <Loading /> : !ins.data.length ? <Empty>The first review runs on Monday at 06:00 IST once posts have been measured.</Empty> : (
          <div className="space-y-4">{ins.data.map((i: any) => (
            <div key={i.id} className="border-b border-slate-100 pb-3 last:border-0">
              <div className="mb-1 text-sm font-semibold">Week of {fmtDate(i.weekStart)} {i.applied && <span className="ml-2 rounded bg-emerald-100 px-1.5 text-xs text-emerald-800">mix updated</span>}</div>
              <p className="whitespace-pre-line text-sm text-slate-700">{i.findings?.text}</p>
              {i.recommendations?.newMix && <p className="mt-1 text-xs text-slate-500">New mix: {Object.entries(i.recommendations.newMix).map(([k, v]) => `${CATEGORY_LABEL[k] ?? k} ${v}%`).join(" · ")}</p>}
            </div>
          ))}</div>
        )}
      </Card>
    </div>
  );
}
