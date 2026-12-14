import { useState } from "react";
import { Plus, CheckCircle2, ShieldAlert, Pencil } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtDate, fmtIst, toIstInput, fromIstInput } from "../lib/format";
import { CATEGORY_LABEL } from "../lib/labels";
import { PageHeader, Card, Tabs, Loading, Empty, Badge, Modal, Field, Toggle } from "../components/ui";

const SEGMENTS: Record<string, string> = { nursery: "Nursery / LKG / UKG", primary: "Primary (I–V)", middle: "Middle (VI–VIII)", secondary: "Secondary (IX–X)", class11: "Class XI", all: "All classes" };

export function Admissions() {
  const [tab, setTab] = useState<"campaigns" | "enquiries" | "seasonal">("campaigns");
  return (
    <div>
      <PageHeader title="Admissions Campaigns" subtitle="Dates, fees, offers and seat availability come only from what you approve here. The AI never invents them." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "campaigns", label: "Admission campaigns" }, { key: "enquiries", label: "Enquiries" }, { key: "seasonal", label: "Festival & event campaigns" }]} />
      {tab === "campaigns" && <Campaigns />}
      {tab === "enquiries" && <Enquiries />}
      {tab === "seasonal" && <Seasonal />}
    </div>
  );
}

/** "2027-2028", "2027 – 28", "2027/28" → "2027-28". Returns "" when it isn't a valid year range. */
export function normalizeAcademicYear(v: string): string {
  const m = (v ?? "").trim().match(/^(\d{4})\s*[-–—/]\s*(\d{2}|\d{4})$/);
  if (!m) return "";
  const end = m[2].slice(-2);
  return (Number(m[1]) + 1) % 100 === Number(end) ? `${m[1]}-${end}` : "";
}

const blank = { name: "", academicYear: "", segment: "all", registrationOpens: "", registrationCloses: "", testDate: "", feeInfoApproved: "", discountApproved: "", scholarshipApproved: "", ctaText: "Enquire about admissions", ctaLink: "", contactPhone: "", postsPerWeek: 3, active: true, classes: [{ className: "Nursery", seatsStatus: "open" }] as { className: string; seatsStatus: string }[] };

function Campaigns() {
  const q = useApi<any[]>("/api/admissions");
  const phases = useApi<any[]>("/api/admissions/phases");
  const [edit, setEdit] = useState<any>(null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  const save = () => run(async () => {
    const n = (v: string) => (v ? v : null);
    const body = { ...edit, academicYear: normalizeAcademicYear(edit.academicYear), registrationOpens: edit.registrationOpens ? fromIstInput(edit.registrationOpens) : null, registrationCloses: edit.registrationCloses ? fromIstInput(edit.registrationCloses) : null, testDate: edit.testDate ? fromIstInput(edit.testDate) : null, feeInfoApproved: n(edit.feeInfoApproved), discountApproved: n(edit.discountApproved), scholarshipApproved: n(edit.scholarshipApproved), ctaLink: edit.ctaLink || "", contactPhone: n(edit.contactPhone) };
    delete body.id; delete body.approved; delete body.approvedAt; delete body.approvedBy; delete body.createdAt; delete body.updatedAt; delete body._count; delete body.phases;
    body.classes = edit.classes.map((c: any) => ({ className: c.className, seatsStatus: c.seatsStatus }));
    if (edit.id) await api.patch(`/api/admissions/${edit.id}`, body); else await api.post("/api/admissions", body);
    setEdit(null); q.reload();
  }, "Saved. It must be approved before the AI uses it.");
  return (
    <div className="space-y-4">
      {can("content:edit") && <button className="btn-primary" onClick={() => setEdit({ ...blank })}><Plus className="size-4" /> New admission campaign</button>}
      {!q.data ? <Loading /> : !q.data.length ? <Empty>No admission campaigns yet. Until one is approved, the AI only posts general awareness and visit invitations, never announcements.</Empty> : q.data.map((c) => (
        <Card key={c.id} title={<span className="flex items-center gap-2">{c.name} <Badge className="bg-slate-100">{c.academicYear}</Badge> {c.approved ? <Badge className="bg-emerald-100 text-emerald-800">approved</Badge> : <Badge className="bg-amber-100 text-amber-900">awaiting approval</Badge>} {!c.active && <Badge className="bg-slate-100">paused</Badge>}</span>}
          actions={<div className="flex gap-2">
            {can("content:edit") && <button className="btn-ghost text-xs" onClick={() => setEdit({ ...c, registrationOpens: toIstInput(c.registrationOpens), registrationCloses: toIstInput(c.registrationCloses), testDate: toIstInput(c.testDate), feeInfoApproved: c.feeInfoApproved ?? "", discountApproved: c.discountApproved ?? "", scholarshipApproved: c.scholarshipApproved ?? "", ctaLink: c.ctaLink ?? "", contactPhone: c.contactPhone ?? "", ctaText: c.ctaText ?? "" })}><Pencil className="size-3.5" /> Edit</button>}
            {can("admissions:approve") && <button className={c.approved ? "btn-secondary text-xs" : "btn bg-emerald-600 text-xs text-white"} disabled={busy} onClick={() => run(async () => { await api.post(`/api/admissions/${c.id}/approve`, { approved: !c.approved }); q.reload(); }, c.approved ? "Approval withdrawn" : "Approved. The AI may now use these details.")}><CheckCircle2 className="size-3.5" /> {c.approved ? "Withdraw approval" : "Approve details"}</button>}
          </div>}>
          <div className="grid gap-4 text-sm md:grid-cols-4">
            <div><div className="label">Segment</div>{SEGMENTS[c.segment]}</div>
            <div><div className="label">Registration</div>{c.registrationOpens ? `${fmtDate(c.registrationOpens)} – ${fmtDate(c.registrationCloses)}` : "Not set"}</div>
            <div><div className="label">Test / interaction</div>{c.testDate ? fmtIst(c.testDate) : "Not set"}</div>
            <div><div className="label">Posts per week</div>{c.postsPerWeek} · {c._count.posts} created</div>
            <div className="md:col-span-2"><div className="label">Classes</div><div className="flex flex-wrap gap-1">{c.classes.map((k: any) => <Badge key={k.id} className={k.seatsStatus === "closed" ? "bg-slate-200 line-through" : k.seatsStatus === "limited" ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-800"}>{k.className} · {k.seatsStatus}</Badge>)}</div></div>
            <div><div className="label">Approved fee wording</div>{c.feeInfoApproved ?? <span className="text-slate-400">None (fees will not be mentioned)</span>}</div>
            <div><div className="label">Offers / scholarships</div>{c.discountApproved || c.scholarshipApproved ? [c.discountApproved, c.scholarshipApproved].filter(Boolean).join(" · ") : <span className="text-slate-400">None</span>}</div>
          </div>
        </Card>
      ))}
      {phases.data && <Card title="How the AI runs a campaign"><ol className="grid gap-2 text-sm md:grid-cols-5">{phases.data.map((p: any, i: number) => <li key={p.phase} className="rounded-lg bg-slate-50 p-3"><div className="font-medium capitalize">{i + 1}. {p.phase} <span className="text-xs font-normal text-slate-500">({p.weeks} wk)</span></div><div className="text-xs text-slate-600">{p.focus}</div></li>)}</ol></Card>}

      <Modal open={!!edit} onClose={() => setEdit(null)} wide title={edit?.id ? "Edit admission campaign" : "New admission campaign"}
        footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy || !edit?.name || !normalizeAcademicYear(edit?.academicYear ?? "")} onClick={save}>Save</button></>}>
        {edit && (
          <div className="space-y-3">
            {edit.id && edit.approved && <div className="flex gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900"><ShieldAlert className="size-4 shrink-0" /> Changing dates, fees, offers or classes removes the approval until it is approved again.</div>}
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Name"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Admissions 2027-28" /></Field>
              <Field label="Academic year" hint={edit.academicYear && !normalizeAcademicYear(edit.academicYear) ? "Use the form 2027-28 (the second year must follow the first)" : "e.g. 2027-28 or 2027-2028"}><input className="input" value={edit.academicYear} onChange={(e) => setEdit({ ...edit, academicYear: e.target.value })} /></Field>
              <Field label="Segment"><select className="input" value={edit.segment} onChange={(e) => setEdit({ ...edit, segment: e.target.value })}>{Object.entries(SEGMENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
              <Field label="Registration opens (IST)"><input type="datetime-local" className="input" value={edit.registrationOpens} onChange={(e) => setEdit({ ...edit, registrationOpens: e.target.value })} /></Field>
              <Field label="Registration closes (IST)"><input type="datetime-local" className="input" value={edit.registrationCloses} onChange={(e) => setEdit({ ...edit, registrationCloses: e.target.value })} /></Field>
              <Field label="Test / interaction date"><input type="datetime-local" className="input" value={edit.testDate} onChange={(e) => setEdit({ ...edit, testDate: e.target.value })} /></Field>
            </div>
            <Field label="Approved fee wording (leave empty to never mention fees)"><input className="input" value={edit.feeInfoApproved} onChange={(e) => setEdit({ ...edit, feeInfoApproved: e.target.value })} placeholder="e.g. Contact the school office for the fee structure" /></Field>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Approved discount / offer"><input className="input" value={edit.discountApproved} onChange={(e) => setEdit({ ...edit, discountApproved: e.target.value })} /></Field>
              <Field label="Approved scholarship wording"><input className="input" value={edit.scholarshipApproved} onChange={(e) => setEdit({ ...edit, scholarshipApproved: e.target.value })} /></Field>
            </div>
            <div className="grid gap-3 md:grid-cols-4">
              <Field label="CTA text"><input className="input" value={edit.ctaText} onChange={(e) => setEdit({ ...edit, ctaText: e.target.value })} /></Field>
              <Field label="CTA link"><input className="input" value={edit.ctaLink} onChange={(e) => setEdit({ ...edit, ctaLink: e.target.value })} placeholder="https://" /></Field>
              <Field label="Contact phone"><input className="input" value={edit.contactPhone} onChange={(e) => setEdit({ ...edit, contactPhone: e.target.value })} /></Field>
              <Field label="Posts per week"><input type="number" min={0} max={21} className="input" value={edit.postsPerWeek} onChange={(e) => setEdit({ ...edit, postsPerWeek: +e.target.value })} /></Field>
            </div>
            <div><span className="label">Classes and seats</span>
              <div className="space-y-1.5">{edit.classes.map((c: any, i: number) => (
                <div key={i} className="flex gap-2"><input className="input" value={c.className} onChange={(e) => { const cl = [...edit.classes]; cl[i] = { ...c, className: e.target.value }; setEdit({ ...edit, classes: cl }); }} />
                  <select className="input w-36" value={c.seatsStatus} onChange={(e) => { const cl = [...edit.classes]; cl[i] = { ...c, seatsStatus: e.target.value }; setEdit({ ...edit, classes: cl }); }}><option value="open">Seats open</option><option value="limited">Limited seats</option><option value="closed">Closed</option></select>
                  <button className="btn-ghost" onClick={() => setEdit({ ...edit, classes: edit.classes.filter((_: any, j: number) => j !== i) })} aria-label="Remove">×</button></div>
              ))}<button className="btn-ghost text-xs" onClick={() => setEdit({ ...edit, classes: [...edit.classes, { className: "", seatsStatus: "open" }] })}><Plus className="size-3" /> Add class</button></div>
            </div>
            <Toggle checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="Campaign active" />
          </div>
        )}
      </Modal>
    </div>
  );
}

const SOURCES = ["whatsapp", "phone", "website", "walk_in", "facebook", "instagram", "other"];
function Enquiries() {
  const q = useApi<any[]>("/api/enquiries?take=200");
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ source: "whatsapp", parentName: "", phoneLast4: "", classInterest: "", notes: "", trackedLinkCode: "" });
  const { can } = useAuth();
  const { busy, run } = useAction();
  return (
    <div className="space-y-4">
      <p className="muted">Record enquiries from WhatsApp, calls and walk-ins so the agent can learn which posts bring families in. Only the last 4 digits of a phone number are stored. Website forms can post here automatically (Settings → Enquiry webhook).</p>
      {can("content:edit") && <button className="btn-primary" onClick={() => setAdd(true)}><Plus className="size-4" /> Record enquiry</button>}
      <Card pad={false}>{!q.data ? <Loading /> : (
        <div className="overflow-x-auto"><table className="table"><thead><tr><th>Received</th><th>Source</th><th>Parent</th><th>Phone</th><th>Class</th><th>From post</th><th>Visit</th><th>Admitted</th></tr></thead>
          <tbody>{q.data.map((e) => (
            <tr key={e.id}><td className="whitespace-nowrap">{fmtIst(e.receivedAt)}</td><td>{e.source.replace("_", " ")}</td><td>{e.parentName ?? "—"}</td><td className="font-mono text-xs">{e.phoneMasked ?? "—"}</td><td>{e.classInterest ?? "—"}</td><td className="max-w-40 truncate">{e.post?.title ?? "—"}</td>
              <td><input type="checkbox" checked={e.visitBooked} disabled={!can("content:edit")} onChange={(ev) => run(async () => { await api.patch(`/api/enquiries/${e.id}`, { visitBooked: ev.target.checked }); q.reload(); })} aria-label="Visit booked" /></td>
              <td><input type="checkbox" checked={e.converted} disabled={!can("content:edit")} onChange={(ev) => run(async () => { await api.patch(`/api/enquiries/${e.id}`, { converted: ev.target.checked }); q.reload(); })} aria-label="Admitted" /></td></tr>
          ))}{!q.data.length && <tr><td colSpan={8} className="text-slate-500">No enquiries recorded yet.</td></tr>}</tbody></table></div>
      )}</Card>
      <Modal open={add} onClose={() => setAdd(false)} title="Record an enquiry"
        footer={<><button className="btn-secondary" onClick={() => setAdd(false)}>Cancel</button><button className="btn-primary" disabled={busy || (!!f.phoneLast4 && !/^\d{4}$/.test(f.phoneLast4))} onClick={() => run(async () => { await api.post("/api/enquiries", { source: f.source, parentName: f.parentName || null, phoneLast4: f.phoneLast4 || null, classInterest: f.classInterest || null, notes: f.notes || null, trackedLinkCode: f.trackedLinkCode || null }); setAdd(false); q.reload(); }, "Enquiry recorded")}>Save</button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Source"><select className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>{SOURCES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select></Field>
          <Field label="Parent's name (optional)"><input className="input" value={f.parentName} onChange={(e) => setF({ ...f, parentName: e.target.value })} /></Field>
          <Field label="Last 4 digits of phone"><input className="input" inputMode="numeric" maxLength={4} value={f.phoneLast4} onChange={(e) => setF({ ...f, phoneLast4: e.target.value.replace(/\D/g, "") })} /></Field>
          <Field label="Class interested in"><input className="input" value={f.classInterest} onChange={(e) => setF({ ...f, classInterest: e.target.value })} /></Field>
          <Field label="Tracked link code (if they mentioned a post)"><input className="input" value={f.trackedLinkCode} onChange={(e) => setF({ ...f, trackedLinkCode: e.target.value })} /></Field>
          <Field label="Notes"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

function Seasonal() {
  const q = useApi<any[]>("/api/campaigns");
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ name: "", kind: "event", description: "", startsAt: "", endsAt: "", postsPerWeek: 2 });
  const { can } = useAuth();
  const { busy, run } = useAction();
  return (
    <div className="space-y-4">
      {can("content:edit") && <button className="btn-primary" onClick={() => setAdd(true)}><Plus className="size-4" /> New campaign</button>}
      <Card pad={false}>{!q.data ? <Loading /> : (
        <table className="table"><thead><tr><th>Name</th><th>Type</th><th>Dates (IST)</th><th>Theme</th><th>Posts</th><th>Active</th></tr></thead>
          <tbody>{q.data.map((c) => (
            <tr key={c.id}><td className="font-medium">{c.name}</td><td>{c.kind}</td><td className="whitespace-nowrap">{fmtDate(c.startsAt)}{fmtDate(c.endsAt) !== fmtDate(c.startsAt) && ` – ${fmtDate(c.endsAt)}`}</td><td className="max-w-64 text-slate-600">{c.description}{c.categories?.length > 0 && <div className="text-xs">{c.categories.map((k: string) => CATEGORY_LABEL[k]).join(", ")}</div>}</td><td>{c._count.posts}</td>
              <td><input type="checkbox" checked={c.active} disabled={!can("content:edit")} onChange={(e) => run(async () => { await api.patch(`/api/campaigns/${c.id}`, { active: e.target.checked }); q.reload(); })} aria-label="Active" /></td></tr>
          ))}</tbody></table>
      )}</Card>
      <Modal open={add} onClose={() => setAdd(false)} title="New campaign"
        footer={<><button className="btn-secondary" onClick={() => setAdd(false)}>Cancel</button><button className="btn-primary" disabled={busy || !f.name || !f.startsAt || !f.endsAt} onClick={() => run(async () => { await api.post("/api/campaigns", { ...f, startsAt: fromIstInput(f.startsAt), endsAt: fromIstInput(f.endsAt) }); setAdd(false); q.reload(); }, "Campaign created")}>Create</button></>}>
        <div className="space-y-3">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Annual Day 2027" /></Field>
          <Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="event">School event</option><option value="festival">Festival</option><option value="awareness">Awareness</option><option value="custom">Custom</option></select></Field>
          <Field label="Theme / what to post about"><textarea className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Starts (IST)"><input type="datetime-local" className="input" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field><Field label="Ends (IST)"><input type="datetime-local" className="input" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></Field></div>
          <Field label="Posts per week"><input type="number" className="input" min={0} max={21} value={f.postsPerWeek} onChange={(e) => setF({ ...f, postsPerWeek: +e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}
