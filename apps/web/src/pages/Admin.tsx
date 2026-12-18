import { useState } from "react";
import { Building2, Copy, ExternalLink, Link2, LogOut, Pencil, Plus, Trash2 } from "lucide-react";
import { Navigate } from "react-router";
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
  const blank = { name: "", slug: "", city: "", state: "", adminEmail: "", aiDailyLimit: "200", expiresAt: "" };
  const [f, setF] = useState(blank);
  const [edit, setEdit] = useState<{ id: string; name: string; expiresAt: string; aiDailyLimit: string; isDefault: boolean; plan: string; proPriceMonthly: string; proUntil: string } | null>(null);
  const [del, setDel] = useState<{ id: string; name: string; slug: string; typed: string } | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [link, setLink] = useState<{ org: string; url: string } | null>(null);

  // Only the platform owner ever sees this page; anyone else is sent to their own dashboard.
  if (!me) return <Navigate to="/login?next=/admin/" replace />;
  if (!me.user.isSuperAdmin) return <Navigate to="/" replace />;

  const submit = () => run(async () => {
    const r = await api.post("/api/admin/orgs", {
      name: f.name, slug: f.slug || undefined, city: f.city || undefined, state: f.state || undefined, adminEmail: f.adminEmail || undefined,
      aiDailyLimit: f.aiDailyLimit === "" ? null : Number(f.aiDailyLimit), expiresAt: f.expiresAt || null,
    });
    setCreate(false); setF(blank); setSlugTouched(false);
    setLink({ org: r.org.name, url: r.invite.url }); q.reload();
  }, "Organization created");

  const invite = (o: any) => run(async () => { const r = await api.post(`/api/admin/orgs/${o.id}/invites`, {}); setLink({ org: o.name, url: r.url }); q.reload(); });
  const setStatus = (o: any, status: string) => run(async () => { await api.patch(`/api/admin/orgs/${o.id}`, { status }); q.reload(); }, status === "active" ? "Organization resumed" : status === "suspended" ? "Organization paused: it stops posting" : "Organization archived");
  const saveEdit = () => edit && run(async () => {
    await api.patch(`/api/admin/orgs/${edit.id}`, { name: edit.name, aiDailyLimit: edit.aiDailyLimit === "" ? null : Number(edit.aiDailyLimit), ...(edit.isDefault ? {} : { expiresAt: edit.expiresAt || null }), plan: edit.plan, proPriceMonthly: edit.proPriceMonthly === "" ? null : Number(edit.proPriceMonthly), proUntil: edit.proUntil || null });
    setEdit(null); q.reload();
  }, "Organization saved");
  const doDelete = () => del && run(async () => { await api.del(`/api/admin/orgs/${del.id}`, { confirmSlug: del.typed }); setDel(null); q.reload(); }, "Organization deleted");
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
          <thead><tr><th>Organization</th><th>Admins</th><th>Facebook / Instagram</th><th>Posts published</th><th>Shared AI / day</th><th>Paid until</th><th>Plan</th><th>Status</th><th></th></tr></thead>
          <tbody>{q.data.map((o) => (
            <tr key={o.id}>
              <td><div className="font-medium">{o.name}</div><a className="text-xs text-navy-700 underline" href={`/${o.slug}/`} target="_blank" rel="noreferrer">/{o.slug}/ <ExternalLink className="inline size-3" /></a></td>
              <td className="text-xs">{o.owners.length ? o.owners.map((u: any) => <div key={u.email}>{u.name} · {u.email}</div>) : <span className="text-amber-700">Not signed up yet{o.pendingInvite ? ` (link sent, expires ${fmtIst(o.pendingInvite.expiresAt)})` : ""}</span>}</td>
              <td className="text-xs">{o.accounts.length ? o.accounts.map((a: any) => <div key={a.platform + a.name}>{a.platform === "FACEBOOK" ? "Facebook" : "Instagram"}: {a.name}</div>) : <span className="text-slate-500">Not connected</span>}</td>
              <td>{o.publishedPosts}</td>
              <td><button className="underline decoration-dotted" onClick={() => setLimit(o)}>{o.aiDailyLimit ?? "No limit"}</button></td>
              <td className="whitespace-nowrap text-xs">{o.isDefault ? <span className="text-slate-500">Never expires</span> : !o.expiresAt ? <span className="text-slate-500">No end date</span>
                : o.expired ? <span className="font-medium text-red-700">Expired {fmtDay(o.expiresAt)}<br />read-only</span>
                : <span className={o.daysLeft <= 30 ? "font-medium text-amber-700" : ""}>{fmtDay(o.expiresAt)}<br /><span className="text-slate-500">{o.daysLeft} days left</span></span>}</td>
              <td className="whitespace-nowrap text-xs">{o.plan === "pro" && !o.proActive ? <Badge className="bg-red-100 text-red-800">Pro ended{o.proUntil ? ` ${fmtDay(o.proUntil)}` : ""}</Badge> : o.plan === "pro" ? <Badge className="bg-amber-100 text-amber-900">★ Pro{o.proPriceMonthly != null ? ` · ₹${o.proPriceMonthly}/mo` : ""}{o.proUntil ? ` · to ${fmtDay(o.proUntil)}` : ""}</Badge> : o.proRequestedAt ? <Badge className="bg-sky-100 text-sky-800">Basic · Pro requested (use Edit)</Badge> : <span className="text-slate-500">Basic</span>}</td>
              <td>{o.status === "active" ? <Badge className="bg-emerald-100 text-emerald-800">active</Badge> : <Badge className="bg-amber-100 text-amber-800">paused</Badge>}</td>
              <td className="whitespace-nowrap text-right">
                <button className="btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => setEdit({ id: o.id, name: o.name, expiresAt: o.expiresAt ?? "", aiDailyLimit: o.aiDailyLimit == null ? "" : String(o.aiDailyLimit), isDefault: o.isDefault, plan: o.plan ?? "basic", proPriceMonthly: o.proPriceMonthly == null ? "" : String(o.proPriceMonthly), proUntil: o.proUntil ?? "" })}><Pencil className="size-3.5" /> Edit</button>
                <button className="btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => invite(o)}><Link2 className="size-3.5" /> New sign-up link</button>
                {!o.isDefault && (o.status === "active"
                  ? <button className="btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => window.confirm(`Pause ${o.name}? Its team can't sign in and nothing is posted until you resume it.`) && setStatus(o, "suspended")}>Pause</button>
                  : <button className="btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => setStatus(o, "active")}>Resume</button>)}
                {!o.isDefault && <button className="btn-ghost px-2 py-1 text-xs text-red-700" disabled={busy} onClick={() => setDel({ id: o.id, name: o.name, slug: o.slug, typed: "" })}><Trash2 className="size-3.5" /> Delete</button>}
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
          <Field label="Paid until (optional)" hint="Last day of the paid period. After it the organization's pages become read-only and nothing is posted. Reminders go to them and to you 30 and 15 days before. Empty = no end date."><input className="input w-48" type="date" value={f.expiresAt} onChange={(e) => setF({ ...f, expiresAt: e.target.value })} /></Field>
          <Field label="Shared AI calls per day" hint="How much of your free AI keys this organization may use each day. They can add their own keys for more. Empty = no limit."><input className="input w-32" inputMode="numeric" value={f.aiDailyLimit} onChange={(e) => setF({ ...f, aiDailyLimit: e.target.value.replace(/\D/g, "") })} /></Field>
        </div>
      </Modal>

      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit organization"
        footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy || !edit || edit.name.trim().length < 2} onClick={saveEdit}>Save</button></>}>
        {edit && <div className="space-y-3">
          <Field label="Name"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          {edit.isDefault ? <p className="text-sm text-slate-500">The main organization never expires.</p> : (
            <Field label="Paid until" hint="To renew, set a later date: the reminders start again for the new date. Empty = no end date.">
              <div className="flex gap-2"><input className="input w-48" type="date" value={edit.expiresAt} onChange={(e) => setEdit({ ...edit, expiresAt: e.target.value })} />
                {edit.expiresAt && <button className="btn-ghost text-xs" onClick={() => setEdit({ ...edit, expiresAt: "" })}>Remove end date</button>}</div>
            </Field>
          )}
          <Field label="Shared AI calls per day" hint="Empty = no limit."><input className="input w-32" inputMode="numeric" value={edit.aiDailyLimit} onChange={(e) => setEdit({ ...edit, aiDailyLimit: e.target.value.replace(/\D/g, "") })} /></Field>
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
            <div className="mb-2 text-sm font-semibold text-amber-900">★ Pro plan (Pro Studio: AI Reels, avatar presenter, cinematic video)</div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Plan"><select className="input" value={edit.plan} onChange={(e) => setEdit({ ...edit, plan: e.target.value })}><option value="basic">Basic</option><option value="pro">Pro</option></select></Field>
              <Field label="Pro price / month (₹)" hint="Shown to them on the Pro page."><input className="input" inputMode="decimal" value={edit.proPriceMonthly} onChange={(e) => setEdit({ ...edit, proPriceMonthly: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
              <Field label="Pro paid until" hint={edit.isDefault ? "Empty = no end date." : "Required. Can't be after the organization's paid-until date. Reminders go out 30 and 15 days before."}><input className="input" type="date" value={edit.proUntil} onChange={(e) => setEdit({ ...edit, proUntil: e.target.value })} /></Field>
            </div>
            <p className="mt-1 text-xs text-amber-900/80">fal.ai costs are paid with the organization's own fal.ai key (your shared keys are only used by the main organization).</p>
          </div>
        </div>}
      </Modal>

      <Modal open={!!del} onClose={() => setDel(null)} title={`Delete ${del?.name ?? ""}?`}
        footer={<><button className="btn-secondary" onClick={() => setDel(null)}>Cancel</button><button className="btn-danger" disabled={busy || !del || del.typed.trim().toLowerCase() !== del.slug} onClick={doDelete}><Trash2 className="size-4" /> Delete organization</button></>}>
        {del && <div className="space-y-3 text-sm">
          <p>Its address /{del.slug}/ stops working at once, its team can't sign in to it, nothing more is posted, and it leaves this list. Its Facebook Page and Instagram posts that are already published are not touched.</p>
          <Field label={`Type ${del.slug} to confirm`}><input className="input font-mono" value={del.typed} onChange={(e) => setDel({ ...del, typed: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}

/** "2027-03-31" → "31 Mar 2027". */
function fmtDay(d?: string | null) {
  if (!d) return "";
  const [y, m, day] = d.split("-").map(Number);
  return `${day} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1]} ${y}`;
}
