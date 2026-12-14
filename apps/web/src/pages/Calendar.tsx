import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, CalendarPlus, PartyPopper } from "lucide-react";
import { api, qs } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { istDate, istKey, istParts, fmtTime, fmtIst } from "../lib/format";
import { CATEGORY_COLOR, CATEGORY_LABEL, FORMAT_LABEL, STATUS_STYLE } from "../lib/labels";
import { PageHeader, Tabs, Loading } from "../components/ui";
import { PostDrawer } from "../components/PostDrawer";
import { NewPostModal } from "../components/NewPost";

type View = "day" | "week" | "month";
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function range(view: View, anchor: Date) {
  const p = istParts(anchor);
  if (view === "day") return { from: istDate(p.y, p.m, p.d), to: istDate(p.y, p.m, p.d + 1) };
  if (view === "week") { const start = p.d - (p.weekday - 1); return { from: istDate(p.y, p.m, start), to: istDate(p.y, p.m, start + 7) }; }
  const first = istDate(p.y, p.m, 1);
  const fw = istParts(first).weekday;
  return { from: istDate(p.y, p.m, 1 - (fw - 1)), to: istDate(p.y, p.m, 1 - (fw - 1) + 42) };
}

export function Calendar() {
  const [view, setView] = useState<View>("month");
  const [anchor, setAnchor] = useState(new Date());
  const { from, to } = useMemo(() => range(view, anchor), [view, anchor]);
  const q = useApi<any>(`/api/calendar${qs({ from: from.toISOString(), to: to.toISOString() })}`);
  const [open, setOpen] = useState<string | null>(null);
  const [newAt, setNewAt] = useState<Date | null>(null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  const p = istParts(anchor);

  const byDay = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const post of q.data?.posts ?? []) { const k = istKey(new Date(post.scheduledAt)); m.set(k, [...(m.get(k) ?? []), post]); }
    return m;
  }, [q.data]);
  const festivals = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of q.data?.festivals ?? []) m.set(istKey(new Date(f.startsAt)), f.name);
    return m;
  }, [q.data]);

  const shift = (n: number) => {
    const a = istParts(anchor);
    setAnchor(view === "month" ? istDate(a.y, a.m + n, 1, 12) : istDate(a.y, a.m, a.d + n * (view === "week" ? 7 : 1), 12));
  };
  const days = Math.round((to.getTime() - from.getTime()) / 86400_000);
  const cells = Array.from({ length: days }, (_, i) => new Date(from.getTime() + i * 86400_000 + 12 * 3600_000));

  /** Drag a post onto another day: keeps its IST time. */
  const drop = (postId: string, day: Date) => {
    const post = q.data.posts.find((x: any) => x.id === postId);
    if (!post) return;
    const t = istParts(new Date(post.scheduledAt)), d = istParts(day);
    const at = istDate(d.y, d.m, d.d, t.hh, t.mm);
    if (at.getTime() === new Date(post.scheduledAt).getTime()) return;
    run(async () => { await api.post(`/api/posts/${postId}/reschedule`, { scheduledAt: at.toISOString() }); q.reload(); }, `Moved to ${fmtIst(at)}`);
  };

  const Chip = ({ post, big = false }: { post: any; big?: boolean }) => (
    <button draggable={can("content:edit") && !["PUBLISHED", "PUBLISHING"].includes(post.status)} onDragStart={(e) => e.dataTransfer.setData("text/post", post.id)}
      onClick={() => setOpen(post.id)} data-testid="cal-post"
      className={`flex w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-[11px] ${CATEGORY_COLOR[post.category]} ${["CANCELLED", "REJECTED"].includes(post.status) ? "opacity-50 line-through" : ""}`} title={`${post.title} · ${post.status}`}>
      <span className={`size-1.5 shrink-0 rounded-full ${STATUS_STYLE[post.status]?.split(" ")[0] ?? "bg-slate-300"} ring-1 ring-black/10`} />
      <span className="tabular-nums">{fmtTime(post.scheduledAt)}</span>
      <span className="truncate">{post.admissionCampaignId ? "🎓 " : ""}{big ? post.title : FORMAT_LABEL[post.format]}</span>
    </button>
  );

  return (
    <div>
      <PageHeader title="Content Calendar" subtitle="Drag a post to another day to reschedule it (time is kept). Colours show the content category."
        actions={can("content:edit") && <>
          <button className="btn-secondary" disabled={busy} onClick={() => run(async () => { const r = await api.post("/api/calendar/plan", {}); q.reload(); return r; }, "Calendar planned for the next two weeks")}><CalendarPlus className="size-4" /> Plan ahead</button>
          <button className="btn-primary" onClick={() => setNewAt(new Date(Date.now() + 86400_000))}><Plus className="size-4" /> New post</button>
        </>} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button className="btn-secondary p-2" onClick={() => shift(-1)} aria-label="Previous"><ChevronLeft className="size-4" /></button>
        <button className="btn-secondary" onClick={() => setAnchor(new Date())}>Today</button>
        <button className="btn-secondary p-2" onClick={() => shift(1)} aria-label="Next"><ChevronRight className="size-4" /></button>
        <div className="ml-2 font-semibold" data-testid="cal-title">{view === "month" ? fmtIst(istDate(p.y, p.m, 15), { month: "long", year: "numeric" }) : view === "week" ? `Week of ${fmtIst(from, { day: "numeric", month: "short" })}` : fmtIst(anchor, { weekday: "long", day: "numeric", month: "long" })}</div>
        <div className="ml-auto"><Tabs value={view} onChange={setView} tabs={[{ key: "day", label: "Day" }, { key: "week", label: "Week" }, { key: "month", label: "Month" }]} /></div>
      </div>
      {!q.data ? <Loading /> : view === "day" ? (
        <div className="card divide-y divide-slate-100">
          {festivals.get(istKey(anchor)) && <div className="flex items-center gap-2 bg-orange-50 px-4 py-2 text-sm text-orange-900"><PartyPopper className="size-4" />{festivals.get(istKey(anchor))}</div>}
          {(byDay.get(istKey(anchor)) ?? []).length === 0 && <p className="p-6 text-sm text-slate-500">Nothing scheduled for this day.</p>}
          {(byDay.get(istKey(anchor)) ?? []).map((post: any) => {
            const m = post.media[0];
            return (
              <button key={post.id} className="flex w-full items-center gap-4 p-3 text-left hover:bg-slate-50" onClick={() => setOpen(post.id)}>
                <span className="w-16 text-sm font-semibold tabular-nums">{fmtTime(post.scheduledAt)}</span>
                <div className="size-16 shrink-0 overflow-hidden rounded bg-slate-100">{m && !m.media.mimeType.startsWith("video") && <img src={m.media.url} alt="" className="size-full object-cover" />}</div>
                <div className="min-w-0 flex-1"><div className="truncate font-medium">{post.title}</div><div className="truncate text-sm text-slate-500">{post.hook ?? post.captionInstagram?.slice(0, 120)}</div></div>
                {post.admissionCampaignId && <span className="rounded bg-red-50 px-2 py-0.5 text-xs text-red-800">🎓 Admission campaign</span>}
                <span className={`rounded px-2 py-0.5 text-xs ${CATEGORY_COLOR[post.category]}`}>{CATEGORY_LABEL[post.category]}</span>
                <span className={`rounded px-2 py-0.5 text-xs ${STATUS_STYLE[post.status]}`}>{post.status.toLowerCase().replace("_", " ")}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">{DAY_NAMES.map((d) => <div key={d} className="px-2 py-1.5">{d}</div>)}</div>
          <div className="grid grid-cols-7">
            {cells.map((day) => {
              const k = istKey(day), dp = istParts(day);
              const inMonth = view !== "month" || dp.m === p.m;
              const today = k === istKey(new Date());
              const posts = byDay.get(k) ?? [];
              return (
                <div key={k} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData("text/post"); if (id) drop(id, day); }}
                  className={`group border-r border-b border-slate-100 p-1.5 ${view === "week" ? "min-h-72" : "min-h-28"} ${inMonth ? "bg-white" : "bg-slate-50/60"}`}>
                  <div className="mb-1 flex items-center justify-between">
                    <button className={`rounded px-1 text-xs ${today ? "bg-navy-800 font-semibold text-white" : inMonth ? "text-slate-700" : "text-slate-400"}`} onClick={() => { setAnchor(day); setView("day"); }}>{dp.d}</button>
                    {can("content:edit") && <button className="hidden rounded p-0.5 text-slate-400 hover:bg-slate-100 group-hover:block" onClick={() => setNewAt(istDate(dp.y, dp.m, dp.d, 19))} aria-label="Add post"><Plus className="size-3" /></button>}
                  </div>
                  {festivals.get(k) && <div className="mb-1 truncate rounded bg-orange-50 px-1 text-[10px] text-orange-800" title={festivals.get(k)}>🎉 {festivals.get(k)}</div>}
                  <div className="space-y-0.5">{posts.map((post: any) => <Chip key={post.id} post={post} big={view === "week"} />)}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2 text-xs">{Object.entries(CATEGORY_LABEL).map(([k, v]) => <span key={k} className={`rounded px-2 py-0.5 ${CATEGORY_COLOR[k]}`}>{v}</span>)}</div>
      <PostDrawer id={open} onClose={() => setOpen(null)} onChanged={q.reload} />
      {newAt && <NewPostModal open onClose={() => setNewAt(null)} defaultAt={newAt} onCreated={(id) => { q.reload(); setOpen(id); }} />}
    </div>
  );
}
