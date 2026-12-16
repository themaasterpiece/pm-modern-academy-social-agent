import { useEffect, useState } from "react";
import { Save, Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtDate } from "../lib/format";
import { PageHeader, Card, Field, Tabs, Loading, Badge, Modal, lines } from "../components/ui";
import { MediaPicker } from "../components/MediaPicker";

export function Brand() {
  const [tab, setTab] = useState<"brand" | "school" | "facts">("brand");
  return (
    <div>
      <PageHeader title="Brand Kit" subtitle="Colours, fonts, logo, voice, the school profile, and the approved facts the AI is allowed to use." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "brand", label: "Visual identity & voice" }, { key: "school", label: "School profile" }, { key: "facts", label: "Approved facts" }]} />
      {tab === "brand" && (
        <div className="mb-4 rounded-lg border border-navy-100 bg-navy-50 px-4 py-3 text-sm text-navy-800" data-testid="contact-hint">
          The phone, WhatsApp, website and address printed on every post come from the{" "}
          <button type="button" className="font-semibold underline" onClick={() => setTab("school")}>School profile</button> tab.
          The WhatsApp number also becomes a tap-to-chat link (opens WhatsApp with "Hi") in Facebook captions.
        </div>
      )}
      {tab === "brand" && <BrandForm />}
      {tab === "school" && <SchoolForm />}
      {tab === "facts" && <Facts />}
    </div>
  );
}

function BrandForm() {
  const q = useApi<any>("/api/brand");
  const [f, setF] = useState<any>(null);
  const [pick, setPick] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const { can, reloadBranding } = useAuth();
  const { busy, run } = useAction();
  useEffect(() => { if (q.data) setF({ ...q.data, doList: q.data.doList.join("\n"), dontList: q.data.dontList.join("\n") }); }, [q.data]);
  if (!f) return <Loading />;
  const colors = ["primaryColor", "secondaryColor", "accentColor", "backgroundColor", "textColor"];
  const save = () => run(async () => {
    await api.put("/api/brand", { primaryColor: f.primaryColor, secondaryColor: f.secondaryColor, accentColor: f.accentColor, backgroundColor: f.backgroundColor, textColor: f.textColor, headingFont: f.headingFont, bodyFont: f.bodyFont, hindiFont: f.hindiFont, logoAssetId: f.logoAssetId ?? null, tagline: f.tagline || null, voiceTone: f.voiceTone, doList: lines(f.doList), dontList: lines(f.dontList), footerText: f.footerText || null, emojiPolicy: f.emojiPolicy });
    q.reload(); reloadBranding();
    setPreview((await api.post("/api/studio/render", { template: "tip_card", size: "portrait", data: { headline: "Small habits, big futures", subtext: f.tagline || "Learning every day", label: "Parent tip", bullets: ["Read together daily", "Ask about their day"], cta: "Visit our campus" } })).preview);
  }, "Brand kit saved. New creatives use it.");
  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
      <Card title="Identity">
        <fieldset disabled={!can("settings:edit")} className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">{colors.map((k) => (
            <Field key={k} label={k.replace("Color", "")}><div className="flex items-center gap-2"><input type="color" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className="h-9 w-10 rounded border border-slate-300" /><input className="input font-mono text-xs" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div></Field>
          ))}</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Heading font"><input className="input" value={f.headingFont} onChange={(e) => setF({ ...f, headingFont: e.target.value })} /></Field>
            <Field label="Body font"><input className="input" value={f.bodyFont} onChange={(e) => setF({ ...f, bodyFont: e.target.value })} /></Field>
            <Field label="Hindi font"><input className="input" value={f.hindiFont} onChange={(e) => setF({ ...f, hindiFont: e.target.value })} /></Field>
          </div>
          <div><span className="label">Logo</span><div className="flex items-center gap-3">{f.logo ? <img src={f.logo.url} alt="Logo" className="h-14 rounded border bg-white p-1" /> : <span className="text-sm text-slate-500">No logo yet. Upload it in Media Library first.</span>}<button className="btn-secondary text-xs" onClick={() => setPick(true)}>Choose logo</button></div></div>
          <Field label="Tagline"><input className="input" value={f.tagline ?? ""} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field>
          <Field label="Brand voice"><textarea className="input min-h-20" value={f.voiceTone} onChange={(e) => setF({ ...f, voiceTone: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Always (one per line)"><textarea className="input min-h-28" value={f.doList} onChange={(e) => setF({ ...f, doList: e.target.value })} /></Field>
            <Field label="Never (one per line)"><textarea className="input min-h-28" value={f.dontList} onChange={(e) => setF({ ...f, dontList: e.target.value })} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Footer text on creatives"><input className="input" value={f.footerText ?? ""} onChange={(e) => setF({ ...f, footerText: e.target.value })} /></Field>
            <Field label="Emoji policy"><input className="input" value={f.emojiPolicy} onChange={(e) => setF({ ...f, emojiPolicy: e.target.value })} /></Field>
          </div>
          <button className="btn-primary" disabled={busy} onClick={save}><Save className="size-4" /> Save brand kit</button>
        </fieldset>
      </Card>
      <Card title="Sample creative">{preview ? <img src={preview} alt="Brand sample" className="rounded-lg" /> : <p className="muted">Save to see a sample creative with these settings.</p>}</Card>
      <MediaPicker open={pick} onClose={() => setPick(false)} onPick={(m) => setF({ ...f, logoAssetId: m.id, logo: m })} />
    </div>
  );
}

function SchoolForm() {
  const q = useApi<any>("/api/school");
  const [f, setF] = useState<any>(null);
  const { can, reloadBranding } = useAuth();
  const { busy, run } = useAction();
  useEffect(() => { if (q.data) setF({ ...q.data, facilities: (q.data.facilities ?? []).join("\n"), usps: (q.data.usps ?? []).join("\n") }); }, [q.data]);
  if (!f) return <Loading />;
  const text = (k: string, label: string, hint?: string) => <Field label={label} hint={hint}><input className="input" value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  const area = (k: string, label: string, hint?: string) => <Field label={label} hint={hint}><textarea className="input min-h-20" value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  const save = () => run(async () => {
    const n = (v: string) => (v?.trim() ? v.trim() : null);
    await api.put("/api/school", {
      name: f.name, shortName: n(f.shortName), board: f.board, affiliationNo: n(f.affiliationNo), schoolType: n(f.schoolType), address: n(f.address), locality: n(f.locality), city: f.city, state: f.state, pinCode: f.pinCode,
      fbLocationId: n(f.fbLocationId), phone: n(f.phone), whatsapp: n(f.whatsapp), email: f.email || "", website: f.website || "", classesOffered: n(f.classesOffered), facilities: lines(f.facilities), usps: lines(f.usps),
      vision: n(f.vision), mission: n(f.mission), principalName: n(f.principalName), principalMessage: n(f.principalMessage), audienceNotes: n(f.audienceNotes),
    });
    reloadBranding();
    q.reload();
  }, "School profile saved");
  return (
    <Card title="School profile">
      <fieldset disabled={!can("settings:edit")} className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">{text("name", "School name")}{text("shortName", "Short name")}{text("board", "Board")}{text("affiliationNo", "CBSE affiliation no.", "Only if verified")}{text("schoolType", "School type")}{text("classesOffered", "Classes offered")}</div>
        <div className="grid gap-3 md:grid-cols-3">{text("address", "Address")}{text("locality", "Locality")}{text("city", "City")}{text("state", "State")}{text("pinCode", "PIN code")}{text("fbLocationId", "Facebook location (Page) ID", "Used to tag the location on posts")}</div>
        <div className="grid gap-3 md:grid-cols-4">{text("phone", "Office phone", "The only number the AI may publish")}{text("whatsapp", "WhatsApp", "Shown on posts; Facebook captions get a tap-to-chat link that opens WhatsApp with \"Hi\"")}{text("email", "Email")}{text("website", "Website")}</div>
        <div className="grid gap-3 md:grid-cols-2">{area("facilities", "Facilities (one per line)", "Only real facilities: the AI mentions these")}{area("usps", "What makes the school different (one per line)")}</div>
        <div className="grid gap-3 md:grid-cols-2">{area("vision", "Vision")}{area("mission", "Mission")}{text("principalName", "Principal's name")}{area("principalMessage", "Principal's message")}</div>
        {area("audienceNotes", "Notes about parents and the community")}
        <button className="btn-primary" disabled={busy} onClick={save}><Save className="size-4" /> Save profile</button>
      </fieldset>
    </Card>
  );
}

const FACT_CATS = ["result", "achievement", "facility", "fee", "testimonial", "contact", "other"];
function Facts() {
  const q = useApi<any[]>("/api/facts");
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ category: "achievement", title: "", statement: "", source: "", validUntil: "" });
  const { can } = useAuth();
  const { busy, run } = useAction();
  return (
    <Card title="Approved facts" actions={can("admissions:approve") && <button className="btn-primary" onClick={() => setOpen(true)}><Plus className="size-4" /> Add fact</button>}>
      <p className="muted mb-3">The AI may only state results, achievements, fees and testimonials that are listed here. Everything else is blocked by the safety policy.</p>
      {!q.data ? <Loading /> : (
        <table className="table"><thead><tr><th>Type</th><th>Fact</th><th>Source</th><th>Valid until</th><th>Status</th><th /></tr></thead>
          <tbody>{q.data.map((x) => (
            <tr key={x.id} className={x.active ? "" : "opacity-50"}><td><Badge className="bg-slate-100">{x.category}</Badge></td><td><div className="font-medium">{x.title}</div><div className="text-slate-600">{x.statement}</div></td><td className="text-xs">{x.source ?? "—"}</td><td className="text-xs">{x.validUntil ? fmtDate(x.validUntil) : "—"}</td><td>{x.active ? <Badge className="bg-emerald-100 text-emerald-800">active</Badge> : <Badge className="bg-slate-100">inactive</Badge>}</td>
              <td>{can("admissions:approve") && x.active && <button className="btn-ghost p-1" aria-label="Deactivate" onClick={() => run(async () => { await api.del(`/api/facts/${x.id}`); q.reload(); }, "Deactivated")}><Trash2 className="size-4" /></button>}</td></tr>
          ))}{!q.data.length && <tr><td colSpan={6} className="text-slate-500">No approved facts yet.</td></tr>}</tbody></table>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Add an approved fact"
        footer={<><button className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy || !f.title || !f.statement} onClick={() => run(async () => { await api.post("/api/facts", { ...f, source: f.source || null, validUntil: f.validUntil ? new Date(f.validUntil).toISOString() : null }); setOpen(false); setF({ category: "achievement", title: "", statement: "", source: "", validUntil: "" }); q.reload(); }, "Fact approved")}>Approve fact</button></>}>
        <div className="space-y-3">
          <Field label="Type"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{FACT_CATS.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Title"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Class X board results 2026" /></Field>
          <Field label="Exact wording the AI may use"><textarea className="input min-h-20" value={f.statement} onChange={(e) => setF({ ...f, statement: e.target.value })} /></Field>
          <Field label="Source / evidence"><input className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="e.g. CBSE result sheet, principal's office" /></Field>
          <Field label="Valid until (optional)"><input type="date" className="input" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></Field>
        </div>
      </Modal>
    </Card>
  );
}
