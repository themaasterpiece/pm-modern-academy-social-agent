import { useState } from "react";
import { CheckCheck, Plus, Send, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst } from "../lib/format";
import { humanize } from "../lib/labels";
import { PageHeader, Card, Loading, Empty, Badge, Modal, Field, Toggle, Tabs } from "../components/ui";

const SEV: Record<string, string> = { info: "bg-sky-100 text-sky-800", warning: "bg-amber-100 text-amber-900", critical: "bg-red-100 text-red-800" };

export function Notifications() {
  const [tab, setTab] = useState<"inbox" | "channels">("inbox");
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title="Notifications" subtitle="Alerts and reports from the agent. Email is sent for each event a channel subscribes to." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "inbox", label: "Inbox" }, ...(can("settings:edit") ? [{ key: "channels" as const, label: "Delivery channels" }] : [])]} />
      {tab === "inbox" ? <Inbox /> : <Channels />}
    </div>
  );
}

function Inbox() {
  const [unread, setUnread] = useState(false);
  const q = useApi<any>(`/api/notifications?limit=100${unread ? "&unread=true" : ""}`);
  const [open, setOpen] = useState<string | null>(null);
  const { run } = useAction();
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3"><Toggle checked={unread} onChange={setUnread} label="Unread only" /><button className="btn-secondary ml-auto" onClick={() => run(async () => { await api.post("/api/notifications/read-all"); q.reload(); }, "All marked as read")}><CheckCheck className="size-4" /> Mark all read</button></div>
      {!q.data ? <Loading /> : !q.data.items.length ? <Empty>No notifications.</Empty> : (
        <ul className="card divide-y divide-slate-100">{q.data.items.map((n: any) => (
          <li key={n.id}><button className={`flex w-full items-start gap-3 p-3 text-left ${n.readAt ? "" : "bg-navy-50/50"}`} onClick={() => { setOpen(open === n.id ? null : n.id); if (!n.readAt) api.post(`/api/notifications/${n.id}/read`).then(() => q.reload()); }}>
            {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-navy-600" />}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{n.title}</span><Badge className={SEV[n.severity]}>{n.severity}</Badge><Badge className="bg-slate-100">{humanize(n.event)}</Badge></div>
              <p className={`mt-0.5 whitespace-pre-line text-sm text-slate-600 ${open === n.id ? "" : "line-clamp-2"}`}>{n.body}</p>
              {open === n.id && n.deliveredChannels && <p className="mt-1 text-xs text-slate-500">Delivered: {n.deliveredChannels.map((d: any) => `${d.kind} ${d.target} (${d.status}${d.error ? `: ${d.error}` : ""})`).join("; ")}</p>}
            </div>
            <span className="shrink-0 text-xs text-slate-500">{fmtIst(n.createdAt, { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })}</span>
          </button></li>
        ))}</ul>
      )}
    </div>
  );
}

function Channels() {
  const q = useApi<any>("/api/notification-channels");
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ kind: "email", target: "", events: [] as string[] });
  const { busy, run } = useAction();
  if (!q.data) return <Loading />;
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <div className="space-y-4">
      {!q.data.emailConfigured && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Email is not configured on the server yet (SMTP_HOST etc. in .env). Notifications are kept in the inbox until it is.</div>}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">WhatsApp: ready to connect once the school has an authorised WhatsApp Business API provider. Channels can be added now and start delivering when it is set up.</div>
      <button className="btn-primary" onClick={() => setAdd(true)}><Plus className="size-4" /> Add channel</button>
      <Card pad={false}><table className="table"><thead><tr><th>On</th><th>Type</th><th>Send to</th><th>Events</th><th /></tr></thead>
        <tbody>{q.data.channels.map((c: any) => (
          <tr key={c.id}><td><Toggle checked={c.enabled} onChange={(v) => run(async () => { await api.patch(`/api/notification-channels/${c.id}`, { enabled: v }); q.reload(); })} /></td><td>{c.kind}</td><td>{c.target}</td><td className="text-xs">{c.events.length ? c.events.map(humanize).join(", ") : "All events"}</td>
            <td className="whitespace-nowrap"><button className="btn-ghost text-xs" disabled={busy} onClick={() => run(async () => { const r = await api.post(`/api/notification-channels/${c.id}/test`); if (!r.ok) throw new Error(r.message); }, "Test sent")}><Send className="size-3.5" /> Test</button><button className="btn-ghost p-1" aria-label="Delete" onClick={() => run(async () => { await api.del(`/api/notification-channels/${c.id}`); q.reload(); }, "Removed")}><Trash2 className="size-4" /></button></td></tr>
        ))}</tbody></table></Card>
      <Modal open={add} onClose={() => setAdd(false)} title="Add a notification channel"
        footer={<><button className="btn-secondary" onClick={() => setAdd(false)}>Cancel</button><button className="btn-primary" disabled={busy || !f.target} onClick={() => run(async () => { await api.post("/api/notification-channels", f); setAdd(false); setF({ kind: "email", target: "", events: [] }); q.reload(); }, "Channel added")}>Add</button></>}>
        <div className="space-y-3">
          <Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="email">Email</option><option value="whatsapp">WhatsApp (when configured)</option></select></Field>
          <Field label={f.kind === "email" ? "Email address" : "Phone with country code"}><input className="input" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} /></Field>
          <div><span className="label">Events (none ticked = all)</span><div className="grid grid-cols-2 gap-1 text-sm">{q.data.events.map((e: string) => <label key={e} className="flex items-center gap-1.5"><input type="checkbox" checked={f.events.includes(e)} onChange={() => setF({ ...f, events: toggle(f.events, e) })} />{humanize(e)}</label>)}</div></div>
        </div>
      </Modal>
    </div>
  );
}
