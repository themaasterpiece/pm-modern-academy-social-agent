import { useState } from "react";
import { Building2, Copy, ExternalLink, Link2, LogOut, Plus } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi, toast } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst } from "../lib/format";
import { Badge, Card, Empty, Field, Loading, Modal, PageHeader } from "../components/ui";

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);

function copy(text: string) {
  navigator.clipboard?.writeText(text).then(() => toast("Link copied", "success"), () => toast("Copy failed: select the link and copy it", "error"));
}

/** /admin: the platform administrator creates organizations and sends their admins a sign-up link. */
export function Admin() {
  const { me, logout } = useAuth();
  const q = useApi<any[]>("/api/admin/orgs");
  const { busy, run } = useAction();
  const [create, setCreate] = useState(false);
  const [f, setF] = useState({ name: "", slug: "", city: "", state: "", adminEmail: "", aiDailyLimit: "200" });
  const [slugTouched, setSlugTouched] = useState(false);
  const [link, setLink] = useState<{ org: string; url: string } | null>(null);

  if (!me?.user.isSuperAdmin) return <div className="p-6"><Empty>Only the platform administrator can open this page.</Empty></div>;

  const submit = () => run(async () => {
    const r = await api.post("/api/admin/orgs", {
      name: f.name, slug: f.slug || undefined, city: f.city || undefined, state: f.state || undefined, adminEmail: f.adminEmail || undefined,
      aiDailyLimit: f.aiDailyLimit === "" ? null : Number(f.aiDailyLimit),
    });
    setCreate(false); setF({ name: "", slug: "", city: "", state: "", adminEmail: "", aiDailyLimit: "200" }); setSlugTouched(false);
    setLink({ org: r.org.name, url: r.invite.url }); q.reload();
  }, "Organization created");

  const invite = (o: any) => run(async () => { const r = await api.post(`/api/admin/orgs/${o.id}/invites`, {}); setLink({ org: o.name, url: r.url }); q.reload(); });
  const setStatus = (o: any, status: string) => run(async () => { await api.patch(`/api/admin/orgs/${o.id}`, { status }); q.reload(); }, status === "active" ? "Organization resumed" : status === "suspended" ? "Organization paused: it stops posting" : "Organization archived");
  const setLimit = (o: any) => {
    const v = window.prompt(`Daily AI calls ${o.name} may make on the shared keys (empty = no limit):`, o.aiDailyLimit ?? "");
    if (v === null) return;
    run(async () => { await api.patch(`/api/admin/orgs/${o.id}`, { aiDailyLimit: v.trim() === "" ? null : Number(v) }); q.reload(); }, "Limit saved");
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <Building2 className="size-6 text-navy-800" />
        <div className="flex-1"><div className="text-sm text-slate-500">Platform administrator</div><div className="font-semibold">{me.user.name}</div></div>
        <button className="btn-ghost" onClick={async () => { await logout(); window.location.href = "/"; }}><LogOut className="size-4" /> Sign out</button>
      </div>
      <PageHeader title="Organizations" subtitle="Each organization has its own address, Brand Kit, posts, Facebook Page and team. Create one, then send its admin the sign-up link."
        actions={<button className="btn-primary" onClick={() => setCreate(true)}><Plus className="size-4" /> New organization</button>} />

      {link && (
        <Card title={`Sign-up link for ${link.org}`}>
          <p className="mb-2 text-sm text-slate-600">Send this link to the organization's admin on WhatsApp or email. It works once and expires in 7 days. They choose their own password; you never see it.</p>
          <div className="flex gap-2"><input className="input flex-1 font-mono text-xs" readOnly value={link.url} onFocus={(e) => e.target.select()} /><button className="btn-secondary" onClick={() => copy(link.url)}><Copy className="size-4" /> Copy</button></div>
        </Card>
      )}

      <Card pad={false}>{!q.data ? <Loading /> : !q.data.length ? <Empty>No organizations yet.</Empty> : (
        <table className="table">
          <thead><tr><th>Organization</th><th>Admins</th><th>Facebook / Instagram</th><th>Posts published</th><th>Shared AI / day</th><th>Status</th><th></th></tr></thead>
          <tbody>{q.data.map((o) => (
            <tr key={o.id}>
              <td><div className="font-medium">{o.name}</div><a className="text-xs text-navy-700 underline" href={`/${o.slug}/`} target="_blank" rel="noreferrer">/{o.slug}/ <ExternalLink className="inline size-3" /></a></td>
              <td className="text-xs">{o.owners.length ? o.owners.map((u: any) => <div key={u.email}>{u.name} · {u.email}</div>) : <span className="text-amber-700">Not signed up yet{o.pendingInvite ? ` (link sent, expires ${fmtIst(o.pendingInvite.expiresAt)})` : ""}</span>}</td>
              <td className="text-xs">{o.accounts.length ? o.accounts.map((a: any) => <div key={a.platform + a.name}>{a.platform === "FACEBOOK" ? "Facebook" : "Instagram"}: {a.name}</div>) : <span className="text-slate-500">Not connected</span>}</td>
              <td>{o.publishedPosts}</td>
              <td><button className="underline decoration-dotted" onClick={() => setLimit(o)}>{o.aiDailyLimit ?? "No limit"}</button></td>
              <td>{o.status === "active" ? <Badge className="bg-emerald-100 text-emerald-800">active</Badge> : <Badge className="bg-amber-100 text-amber-800">paused</Badge>}</td>
              <td className="whitespace-nowrap text-right">
                <button className="btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => invite(o)}><Link2 className="size-3.5" /> New sign-up link</button>
                {!o.isDefault && (o.status === "active"
                  ? <button className="btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => window.confirm(`Pause ${o.name}? Its team can't sign in and nothing is posted until you resume it.`) && setStatus(o, "suspended")}>Pause</button>
                  : <><button className="btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => setStatus(o, "active")}>Resume</button>
                    <button className="btn-ghost px-2 py-1 text-xs text-red-700" disabled={busy} onClick={() => window.confirm(`Archive ${o.name}? It disappears from this list. Its data is kept.`) && setStatus(o, "archived")}>Archive</button></>)}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}</Card>

      <Modal open={create} onClose={() => setCreate(false)} title="New organization"
        footer={<><button className="btn-secondary" onClick={() => setCreate(false)}>Cancel</button><button className="btn-primary" disabled={busy || f.name.trim().length < 2} onClick={submit}>Create and get sign-up link</button></>}>
        <div className="space-y-3">
          <Field label="Name (as on its Facebook Page)"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: slugTouched ? f.slug : slugify(e.target.value) })} /></Field>
          <Field label="Web address" hint={`${window.location.origin}/${f.slug || "…"}/`}><input className="input font-mono" value={f.slug} onChange={(e) => { setSlugTouched(true); setF({ ...f, slug: slugify(e.target.value) }); }} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Town or city"><input className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
            <Field label="State"><input className="input" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} /></Field>
          </div>
          <Field label="Admin's email (optional)" hint="If given, only this email can use the sign-up link."><input className="input" type="email" value={f.adminEmail} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} /></Field>
          <Field label="Shared AI calls per day" hint="How much of your free AI keys this organization may use each day. They can add their own keys for more. Empty = no limit."><input className="input w-32" inputMode="numeric" value={f.aiDailyLimit} onChange={(e) => setF({ ...f, aiDailyLimit: e.target.value.replace(/\D/g, "") })} /></Field>
        </div>
      </Modal>
    </div>
  );
}
