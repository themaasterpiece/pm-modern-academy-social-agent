import { useRef, useState } from "react";
import { Upload, Trash2, ShieldAlert } from "lucide-react";
import { api, qs } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtDate } from "../lib/format";
import { ORIGIN_LABEL } from "../lib/labels";
import { PageHeader, Card, Field, Loading, Empty, Badge, Modal, Toggle } from "../components/ui";

const ORIGIN_STYLE: Record<string, string> = { REAL_SCHOOL_PHOTO: "bg-emerald-100 text-emerald-800", AI_GENERATED: "bg-violet-100 text-violet-800", LICENSED_STOCK: "bg-sky-100 text-sky-800", RENDERED_CREATIVE: "bg-slate-200 text-slate-700", UPLOADED_OTHER: "bg-slate-100 text-slate-600" };

export function Media() {
  const [origin, setOrigin] = useState("");
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const q = useApi<any>(`/api/media${qs({ origin, kind, q: search, take: 120 })}`);
  const [up, setUp] = useState(false);
  const [sel, setSel] = useState<any>(null);
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title="Media Library" subtitle="Real school photos, AI illustrations and licensed stock are kept apart. Photos showing identifiable students cannot be used until consent is recorded."
        actions={can("media:upload") && <button className="btn-primary" onClick={() => setUp(true)}><Upload className="size-4" /> Upload</button>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <select className="input w-auto" value={origin} onChange={(e) => setOrigin(e.target.value)} aria-label="Source"><option value="">All sources</option>{Object.entries(ORIGIN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select className="input w-auto" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type"><option value="">All types</option><option value="image">Images</option><option value="video">Videos</option><option value="audio">Audio</option></select>
        <input className="input w-64" placeholder="Search title or tag" value={search} onChange={(e) => setSearch(e.target.value)} />
        {q.data && <span className="self-center text-sm text-slate-500">{q.data.total} items</span>}
      </div>
      {!q.data ? <Loading /> : !q.data.items.length ? <Empty>No media yet. Upload real school photos (with consent) or generate creatives in the AI Studio.</Empty> : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6" data-testid="media-grid">
          {q.data.items.map((m: any) => (
            <button key={m.id} onClick={() => setSel(m)} className="card overflow-hidden text-left">
              <div className="relative aspect-square bg-slate-100">
                {m.kind === "video" ? <video src={m.url} className="size-full object-cover" muted preload="metadata" /> : m.kind === "audio" ? <div className="flex size-full items-center justify-center text-xs text-slate-500">Audio</div> : <img src={m.url} alt={m.title ?? ""} loading="lazy" className="size-full object-cover" />}
                {!m.approvedForUse && <span className="absolute top-1 left-1 flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-medium text-white"><ShieldAlert className="size-3" /> needs consent</span>}
              </div>
              <div className="p-2"><Badge className={ORIGIN_STYLE[m.origin]}>{ORIGIN_LABEL[m.origin]}</Badge><div className="mt-1 truncate text-xs text-slate-600">{m.title}</div></div>
            </button>
          ))}
        </div>
      )}
      <UploadModal open={up} onClose={() => setUp(false)} onDone={q.reload} />
      <DetailModal media={sel} onClose={() => setSel(null)} onChanged={() => { q.reload(); setSel(null); }} />
    </div>
  );
}

function UploadModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ origin: "REAL_SCHOOL_PHOTO", title: "", tags: "", identifiable: false, consent: false, consentReference: "", licenseInfo: "" });
  const { busy, run } = useAction();
  const submit = () => run(async () => {
    const fd = new FormData();
    fd.set("origin", f.origin); fd.set("title", f.title); fd.set("tags", f.tags);
    fd.set("containsIdentifiableStudents", String(f.identifiable)); fd.set("consentDocumented", String(f.consent));
    if (f.consentReference) fd.set("consentReference", f.consentReference);
    if (f.licenseInfo) fd.set("licenseInfo", f.licenseInfo);
    for (const x of Array.from(file.current?.files ?? [])) fd.append("file", x);
    const r = await api.upload("/api/media", fd);
    onDone(); onClose();
    return r;
  }, "Uploaded");
  return (
    <Modal open={open} onClose={onClose} title="Upload media"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={submit} data-testid="upload-submit">Upload</button></>}>
      <div className="space-y-3">
        <input ref={file} type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,audio/mpeg,audio/wav" className="block text-sm" data-testid="upload-input" />
        <Field label="What is it?"><select className="input" value={f.origin} onChange={(e) => setF({ ...f, origin: e.target.value })}><option value="REAL_SCHOOL_PHOTO">Real photo taken at PM Modern Academy</option><option value="LICENSED_STOCK">Licensed stock photo</option><option value="UPLOADED_OTHER">Logo, graphic or other</option></select></Field>
        <Field label="Title"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Tags (comma separated)"><input className="input" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} placeholder="library, sports day, logo" /></Field>
        {f.origin === "REAL_SCHOOL_PHOTO" && (
          <div className="space-y-2 rounded-lg bg-amber-50 p-3">
            <Toggle checked={f.identifiable} onChange={(v) => setF({ ...f, identifiable: v })} label="Students can be recognised in this photo" />
            {f.identifiable && <>
              <Toggle checked={f.consent} onChange={(v) => setF({ ...f, consent: v })} label="The school has documented parental permission" />
              <input className="input" placeholder="Consent reference (e.g. consent register page, form number)" value={f.consentReference} onChange={(e) => setF({ ...f, consentReference: e.target.value })} />
              {!f.consent && <p className="text-xs text-amber-900">This photo will be stored but cannot be used in any post until consent is recorded.</p>}
            </>}
          </div>
        )}
        {f.origin === "LICENSED_STOCK" && <Field label="Licence details"><input className="input" value={f.licenseInfo} onChange={(e) => setF({ ...f, licenseInfo: e.target.value })} placeholder="e.g. Unsplash licence, photographer name" /></Field>}
      </div>
    </Modal>
  );
}

function DetailModal({ media, onClose, onChanged }: { media: any; onClose: () => void; onChanged: () => void }) {
  const [f, setF] = useState<any>(null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  if (media && (!f || f.id !== media.id)) setF({ ...media, tags: media.tags.join(", ") });
  if (!media || !f) return null;
  return (
    <Modal open onClose={() => { setF(null); onClose(); }} wide title={media.title ?? "Media"}>
      <div className="grid gap-5 md:grid-cols-2">
        <div>{media.kind === "video" ? <video src={media.url} controls className="w-full rounded-lg" /> : media.kind === "audio" ? <audio src={media.url} controls className="w-full" /> : <img src={media.url} alt="" className="w-full rounded-lg" />}
          <p className="mt-2 text-xs text-slate-500">{media.width && `${media.width}×${media.height} · `}{Math.round(media.bytes / 1024)} KB · added {fmtDate(media.createdAt)}{media.aiProvider && ` · ${media.aiProvider}${media.aiModel ? ` (${media.aiModel})` : ""}`}</p>
          {media.aiPrompt && <p className="mt-1 text-xs text-slate-500">Prompt: {media.aiPrompt}</p>}
        </div>
        <fieldset disabled={!can("media:upload")} className="space-y-3">
          <Field label="Source"><select className="input" value={f.origin} disabled={media.origin === "AI_GENERATED"} onChange={(e) => setF({ ...f, origin: e.target.value })}>{Object.entries(ORIGIN_LABEL).map(([k, v]) => <option key={k} value={k} disabled={k === "AI_GENERATED" && media.origin !== "AI_GENERATED"}>{v}</option>)}</select></Field>
          {media.origin === "AI_GENERATED" && <p className="text-xs text-violet-700">AI images stay labelled as AI-generated and can never be relabelled as real photos.</p>}
          <Field label="Title"><input className="input" value={f.title ?? ""} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Tags"><input className="input" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></Field>
          <Toggle checked={f.containsIdentifiableStudents} onChange={(v) => setF({ ...f, containsIdentifiableStudents: v })} label="Identifiable students" />
          <Toggle checked={f.consentDocumented} onChange={(v) => setF({ ...f, consentDocumented: v })} label="Consent documented" />
          <Field label="Consent reference"><input className="input" value={f.consentReference ?? ""} onChange={(e) => setF({ ...f, consentReference: e.target.value })} /></Field>
          <div className="flex gap-2">
            <button className="btn-primary" disabled={busy} onClick={() => run(async () => { await api.patch(`/api/media/${media.id}`, { title: f.title, origin: f.origin, tags: f.tags.split(",").map((t: string) => t.trim()).filter(Boolean), containsIdentifiableStudents: f.containsIdentifiableStudents, consentDocumented: f.consentDocumented, consentReference: f.consentReference || null }); onChanged(); }, "Saved")}>Save</button>
            <button className="btn-ghost text-red-700" disabled={busy} onClick={() => run(async () => { await api.del(`/api/media/${media.id}`); onChanged(); }, "Deleted")}><Trash2 className="size-4" /> Delete</button>
          </div>
        </fieldset>
      </div>
    </Modal>
  );
}
