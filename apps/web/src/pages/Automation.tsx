import { useState } from "react";
import { Plus, Play, Pencil, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst } from "../lib/format";
import { CATEGORIES, CATEGORY_LABEL, FORMATS, FORMAT_LABEL, PLATFORM_LABEL } from "../lib/labels";
import { PageHeader, Card, Loading, Badge, Modal, Field, Toggle, Tabs } from "../components/ui";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const blank = { name: "", enabled: true, daysOfWeek: [1, 2, 3, 4, 5, 6, 7], timeOfDay: "07:30", formats: ["IMAGE"], platforms: ["FACEBOOK", "INSTAGRAM"], categories: [] as string[], maxPerDay: 1, priority: 0 };

export function Automation() {
  const [tab, setTab] = useState<"rules" | "tasks">("rules");
  return (
    <div>
      <PageHeader title="Automation Rules" subtitle="When the agent posts, what it posts, and the background tasks it runs. All times are IST; the server stores UTC." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "rules", label: "Posting schedule" }, { key: "tasks", label: "Background tasks" }]} />
      {tab === "rules" ? <PostingRules /> : <Tasks />}
    </div>
  );
}

function PostingRules() {
  const q = useApi<any[]>("/api/posting-rules");
  const [edit, setEdit] = useState<any>(null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const save = () => run(async () => {
    const { id, createdAt, updatedAt, validFrom, validUntil, campaignId, ...body } = edit;
    if (id) await api.patch(`/api/posting-rules/${id}`, body); else await api.post("/api/posting-rules", body);
    setEdit(null); q.reload();
  }, "Schedule saved. The calendar uses it for new slots.");
  const perWeek = (q.data ?? []).filter((r) => r.enabled).reduce((a, r) => a + r.daysOfWeek.length * r.maxPerDay, 0);
  const reels = (q.data ?? []).filter((r) => r.enabled && r.formats.includes("REEL")).reduce((a, r) => a + r.daysOfWeek.length / r.formats.length, 0);
  const stories = (q.data ?? []).filter((r) => r.enabled && r.formats.includes("STORY")).reduce((a, r) => a + r.daysOfWeek.length / r.formats.length, 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {can("settings:edit") && <button className="btn-primary" onClick={() => setEdit({ ...blank })}><Plus className="size-4" /> Add time slot</button>}
        <span className="text-sm text-slate-600">About <strong>{perWeek}</strong> posts a week, including ~{Math.round(reels)} Reels and ~{Math.round(stories)} Stories.</span>
      </div>
      <Card pad={false}>{!q.data ? <Loading /> : (
        <div className="overflow-x-auto"><table className="table" data-testid="posting-rules"><thead><tr><th>On</th><th>Name</th><th>Time (IST)</th><th>Days</th><th>Formats</th><th>Platforms</th><th>Categories</th><th /></tr></thead>
          <tbody>{q.data.map((r) => (
            <tr key={r.id} className={r.enabled ? "" : "opacity-50"}>
              <td><Toggle checked={r.enabled} disabled={!can("settings:edit")} onChange={(v) => run(async () => { await api.patch(`/api/posting-rules/${r.id}`, { enabled: v }); q.reload(); })} /></td>
              <td className="font-medium">{r.name}</td><td className="tabular-nums">{r.timeOfDay}</td>
              <td className="text-xs">{r.daysOfWeek.length === 7 ? "Every day" : r.daysOfWeek.map((d: number) => DAYS[d - 1]).join(", ")}</td>
              <td className="text-xs">{r.formats.map((f: string) => FORMAT_LABEL[f]).join(" / ")}</td>
              <td className="text-xs">{r.platforms.map((p: string) => PLATFORM_LABEL[p]).join(" + ")}</td>
              <td className="text-xs">{r.categories.length ? r.categories.map((c: string) => CATEGORY_LABEL[c]).join(", ") : <span className="text-slate-400">Strategy mix</span>}</td>
              <td className="whitespace-nowrap">{can("settings:edit") && <><button className="btn-ghost p-1" aria-label="Edit" onClick={() => setEdit({ ...r })}><Pencil className="size-4" /></button><button className="btn-ghost p-1" aria-label="Delete" onClick={() => run(async () => { await api.del(`/api/posting-rules/${r.id}`); q.reload(); }, "Removed")}><Trash2 className="size-4" /></button></>}</td>
            </tr>
          ))}</tbody></table></div>
      )}</Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit time slot" : "New time slot"}
        footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy || !edit?.name || !edit?.daysOfWeek.length || !edit?.formats.length || !edit?.platforms.length} onClick={save}>Save</button></>}>
        {edit && <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3"><Field label="Name"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Morning feed" /></Field><Field label="Time (IST)"><input type="time" className="input" value={edit.timeOfDay} onChange={(e) => setEdit({ ...edit, timeOfDay: e.target.value })} /></Field></div>
          <div><span className="label">Days</span><div className="flex flex-wrap gap-1">{DAYS.map((d, i) => <button key={d} type="button" onClick={() => setEdit({ ...edit, daysOfWeek: toggle(edit.daysOfWeek, i + 1).sort() })} className={`rounded-lg border px-2.5 py-1 text-sm ${edit.daysOfWeek.includes(i + 1) ? "border-navy-700 bg-navy-800 text-white" : "border-slate-300"}`}>{d}</button>)}</div></div>
          <div><span className="label">Formats (rotated day by day)</span><div className="flex flex-wrap gap-3 text-sm">{FORMATS.map((f) => <label key={f} className="flex items-center gap-1.5"><input type="checkbox" checked={edit.formats.includes(f)} onChange={() => setEdit({ ...edit, formats: toggle(edit.formats, f) })} />{FORMAT_LABEL[f]}</label>)}</div></div>
          <div><span className="label">Platforms</span><div className="flex gap-3 text-sm">{["FACEBOOK", "INSTAGRAM"].map((p) => <label key={p} className="flex items-center gap-1.5"><input type="checkbox" checked={edit.platforms.includes(p)} onChange={() => setEdit({ ...edit, platforms: toggle(edit.platforms, p) })} />{PLATFORM_LABEL[p]}</label>)}</div></div>
          <div><span className="label">Limit to categories (empty = follow the strategy mix)</span><div className="flex flex-wrap gap-2 text-sm">{CATEGORIES.map((c) => <label key={c} className="flex items-center gap-1.5"><input type="checkbox" checked={edit.categories.includes(c)} onChange={() => setEdit({ ...edit, categories: toggle(edit.categories, c) })} />{CATEGORY_LABEL[c]}</label>)}</div></div>
          <div className="grid grid-cols-2 gap-3"><Field label="Posts per slot"><input type="number" min={1} max={5} className="input" value={edit.maxPerDay} onChange={(e) => setEdit({ ...edit, maxPerDay: +e.target.value })} /></Field><Field label="Priority"><input type="number" className="input" value={edit.priority} onChange={(e) => setEdit({ ...edit, priority: +e.target.value })} /></Field></div>
          <Toggle checked={edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} label="Enabled" />
        </div>}
      </Modal>
    </div>
  );
}

function Tasks() {
  const q = useApi<any[]>("/api/automation/rules", { refreshMs: 30_000 });
  const [cronEdit, setCronEdit] = useState<{ id: string; cron: string } | null>(null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  return (
    <Card pad={false}>{!q.data ? <Loading /> : (
      <div className="overflow-x-auto"><table className="table"><thead><tr><th>On</th><th>Task</th><th>Schedule (cron, IST)</th><th>Last run</th><th>Result</th><th /></tr></thead>
        <tbody>{q.data.map((r) => (
          <tr key={r.id}>
            <td><Toggle checked={r.enabled} disabled={!can("settings:edit")} onChange={(v) => run(async () => { await api.patch(`/api/automation/rules/${r.id}`, { enabled: v }); q.reload(); })} /></td>
            <td><div className="font-medium">{r.name}</div><div className="text-xs text-slate-500">{r.description}</div></td>
            <td>{cronEdit && cronEdit.id === r.id ? <div className="flex gap-1"><input className="input w-36 font-mono text-xs" value={cronEdit.cron} onChange={(e) => setCronEdit({ id: r.id, cron: e.target.value })} /><button className="btn-secondary text-xs" onClick={() => run(async () => { await api.patch(`/api/automation/rules/${r.id}`, { cron: cronEdit.cron }); setCronEdit(null); q.reload(); }, "Schedule updated")}>Save</button></div>
              : <button className="font-mono text-xs underline decoration-dotted" disabled={!can("settings:edit")} onClick={() => setCronEdit({ id: r.id, cron: r.cron })}>{r.cron}</button>}</td>
            <td className="whitespace-nowrap text-xs">{fmtIst(r.lastRunAt)}</td>
            <td className="max-w-64 text-xs">{r.lastStatus && <Badge className={r.lastStatus === "ok" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}>{r.lastStatus}</Badge>} <span className="break-all text-slate-500">{r.lastMessage?.slice(0, 120)}</span></td>
            <td>{can("settings:edit") && r.runnable && <button className="btn-ghost text-xs" disabled={busy} onClick={() => run(async () => { await api.post(`/api/automation/rules/${r.id}/run`); setTimeout(q.reload, 3000); }, `${r.name} started`)}><Play className="size-3.5" /> Run now</button>}</td>
          </tr>
        ))}</tbody></table></div>
    )}</Card>
  );
}
