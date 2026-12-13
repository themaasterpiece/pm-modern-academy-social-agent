import { useState } from "react";
import { RefreshCw, Plus, ExternalLink } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst } from "../lib/format";
import { PageHeader, Card, Loading, Empty, Badge, Modal, Field, lines } from "../components/ui";

const NA = <span className="text-slate-400 italic">Not publicly available</span>;
const QUALITY: Record<string, string> = { verified: "bg-emerald-100 text-emerald-800", partial: "bg-amber-100 text-amber-900", unverified: "bg-slate-100 text-slate-600" };

const FIELD_LABEL: Record<string, string> = {
  facebookUrl: "Facebook page", instagramUrl: "Instagram profile", instagramUsername: "Instagram handle", followers: "follower count",
  postingFrequency: "posting frequency", engagementNotes: "engagement", contentThemes: "content themes", brandingStyle: "branding style",
  admissionCampaigns: "admission campaigns", distanceKm: "distance", fees: "fees", results: "board results", classesOffered: "classes offered",
  facilities: "facilities", address: "address", website: "website", cbseAffiliation: "CBSE affiliation",
};

export function Competitors() {
  const list = useApi<any[]>("/api/competitors");
  const sum = useApi<any>("/api/competitors/summary");
  const [sel, setSel] = useState<string | null>(null);
  const [add, setAdd] = useState(false);
  const { can } = useAuth();
  const { busy, run } = useAction();
  return (
    <div className="space-y-5">
      <PageHeader title="Competitor Research" subtitle="CBSE schools around Gaya, from public sources only. Missing information is labelled, never guessed. Refreshed weekly."
        actions={can("competitors:edit") && <>
          <button className="btn-secondary" onClick={() => setAdd(true)}><Plus className="size-4" /> Add school</button>
          <button className="btn-primary" disabled={busy} onClick={() => run(() => api.post("/api/competitors/refresh"), "Refresh queued. Results appear in a few minutes.")}><RefreshCw className="size-4" /> Refresh research</button>
        </>} />
      {sum.data && (
        <div className="grid gap-4 md:grid-cols-3">
          <Card title="Coverage"><div className="text-3xl font-semibold">{sum.data.tracked}</div><p className="muted">schools tracked · {sum.data.withWebsite} websites · {sum.data.withInstagram} Instagram</p></Card>
          <Card title="Common content themes"><ul className="space-y-0.5 text-sm">{sum.data.topThemes.map((t: any) => <li key={t.theme}>{t.theme} <span className="text-slate-400">· {t.schools}</span></li>)}{!sum.data.topThemes.length && <li className="muted">No data yet</li>}</ul></Card>
          <Card title="Opportunities for PM Modern Academy"><ul className="list-disc space-y-0.5 pl-4 text-sm">{sum.data.opportunities.map((o: string) => <li key={o}>{o}</li>)}{!sum.data.opportunities.length && <li className="muted">No data yet</li>}</ul></Card>
        </div>
      )}
      <Card title="Schools" pad={false}>
        {!list.data ? <Loading /> : !list.data.length ? <div className="p-4"><Empty>No competitors yet. Run “Refresh research” or add schools manually.</Empty></div> : (
          <div className="overflow-x-auto"><table className="table" data-testid="competitor-table">
            <thead><tr><th>School</th><th>Locality</th><th>Distance</th><th>CBSE affiliation</th><th>Online</th><th>Data</th></tr></thead>
            <tbody>{list.data.map((c: any) => (
              <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSel(c.id)}>
                <td className="font-medium">{c.name}</td>
                <td>{c.locality ?? NA}</td>
                <td className="tabular-nums">{c.distanceKm != null ? `${c.distanceKm} km` : NA}</td>
                <td>{c.cbseAffiliation ? <span>{c.cbseAffiliation}{c.affiliationVerified && <Badge className="ml-1 bg-emerald-100 text-emerald-800">verified</Badge>}</span> : NA}</td>
                <td className="space-x-2 text-xs">{c.website && <a className="text-navy-700 underline" href={c.website} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Web</a>}{c.facebookUrl && <a className="text-navy-700 underline" href={c.facebookUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>FB</a>}{c.instagramUrl && <a className="text-navy-700 underline" href={c.instagramUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>IG</a>}{!c.website && !c.facebookUrl && !c.instagramUrl && NA}</td>
                <td><Badge className={QUALITY[c.dataQuality] ?? QUALITY.unverified}>{c.dataQuality ?? "unverified"}</Badge></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {sum.data?.recent?.length > 0 && <Card title="Recent changes spotted"><ul className="space-y-1 text-sm">{sum.data.recent.map((r: any, i: number) => <li key={i}><span className="text-slate-500">{fmtIst(r.at, { day: "2-digit", month: "short" })}</span> · <strong>{r.school}</strong>: {r.summary}</li>)}</ul></Card>}
      <CompetitorModal id={sel} onClose={() => setSel(null)} onSaved={list.reload} />
      <AddModal open={add} onClose={() => setAdd(false)} onSaved={() => { list.reload(); sum.reload(); }} />
    </div>
  );
}

function ListBlock({ title, items }: { title: string; items?: string[] }) {
  return <div><div className="label">{title}</div>{items?.length ? <ul className="list-disc space-y-0.5 pl-4 text-sm">{items.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="text-sm">{NA}</p>}</div>;
}

function CompetitorModal({ id, onClose, onSaved }: { id: string | null; onClose: () => void; onSaved: () => void }) {
  const q = useApi<any>(id ? `/api/competitors/${id}` : null);
  const [note, setNote] = useState("");
  const { can } = useAuth();
  const { busy, run } = useAction();
  const c = q.data;
  return (
    <Modal open={!!id} onClose={onClose} wide title={c?.name ?? "School"}>
      {!c ? <Loading /> : (
        <div className="space-y-4 text-sm">
          <div className="grid gap-3 md:grid-cols-3">
            <div><div className="label">Address</div>{c.address ?? c.locality ?? NA}</div>
            <div><div className="label">Classes offered</div>{c.classesOffered ?? NA}</div>
            <div><div className="label">Posting frequency</div>{c.postingFrequency ?? NA}</div>
            <div><div className="label">Admission campaigns</div>{c.admissionCampaigns ?? NA}</div>
            <div><div className="label">Engagement</div>{c.engagementNotes ?? NA}</div>
            <div><div className="label">Branding style</div>{c.brandingStyle ?? NA}</div>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <ListBlock title="Facilities advertised" items={c.facilities} /><ListBlock title="Content themes" items={c.contentThemes} /><ListBlock title="USPs" items={c.usps} />
            <ListBlock title="Strengths" items={c.strengths} /><ListBlock title="Gaps in their marketing" items={c.weaknesses} /><ListBlock title="Our opportunities" items={c.opportunities} />
          </div>
          {c.unavailable?.length > 0 && <p className="text-xs text-slate-500">Not publicly available: {c.unavailable.map((f: string) => FIELD_LABEL[f] ?? f).join(", ")}</p>}
          <div><div className="label">Sources</div><ul className="space-y-0.5">{(c.sources ?? []).map((s: any) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-navy-700 underline">{s.title ?? s.url} <ExternalLink className="size-3" /></a>{s.accessedAt && <span className="text-xs text-slate-400"> · {s.accessedAt.slice(0, 10)}</span>}</li>)}{!c.sources?.length && <li>{NA}</li>}</ul></div>
          <div><div className="label">Observations</div><ul className="space-y-1">{c.observations.map((o: any) => <li key={o.id}><span className="text-slate-500">{fmtIst(o.observedAt, { day: "2-digit", month: "short", year: "numeric" })}</span> · {o.summary}</li>)}{!c.observations.length && <li className="muted">None yet</li>}</ul>
            {can("competitors:edit") && <div className="mt-2 flex gap-2"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add an observation (e.g. started an admissions campaign)" /><button className="btn-secondary" disabled={busy || note.length < 2} onClick={() => run(async () => { await api.post(`/api/competitors/${c.id}/observations`, { summary: note }); setNote(""); q.reload(); onSaved(); }, "Saved")}>Add</button></div>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function AddModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: "", locality: "", website: "", facebookUrl: "", instagramUrl: "", cbseAffiliation: "", facilities: "", source: "" });
  const { busy, run } = useAction();
  return (
    <Modal open={open} onClose={onClose} title="Add a school"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || f.name.length < 2} onClick={() => run(async () => {
        await api.post("/api/competitors", { name: f.name, locality: f.locality || null, website: f.website || "", facebookUrl: f.facebookUrl || "", instagramUrl: f.instagramUrl || "", cbseAffiliation: f.cbseAffiliation || null, facilities: lines(f.facilities), sources: f.source ? [{ url: f.source, accessedAt: new Date().toISOString() }] : [], dataQuality: "unverified" });
        onSaved(); onClose();
      }, "School added")}>Add</button></>}>
      <div className="grid gap-3">
        <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Locality"><input className="input" value={f.locality} onChange={(e) => setF({ ...f, locality: e.target.value })} /></Field>
        <Field label="Website"><input className="input" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} placeholder="https://" /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Facebook URL"><input className="input" value={f.facebookUrl} onChange={(e) => setF({ ...f, facebookUrl: e.target.value })} /></Field><Field label="Instagram URL"><input className="input" value={f.instagramUrl} onChange={(e) => setF({ ...f, instagramUrl: e.target.value })} /></Field></div>
        <Field label="CBSE affiliation (as published)"><input className="input" value={f.cbseAffiliation} onChange={(e) => setF({ ...f, cbseAffiliation: e.target.value })} /></Field>
        <Field label="Facilities (one per line)"><textarea className="input" value={f.facilities} onChange={(e) => setF({ ...f, facilities: e.target.value })} /></Field>
        <Field label="Source URL" hint="Where this information was found."><input className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
