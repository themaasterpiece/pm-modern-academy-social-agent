import { useState } from "react";
import { RefreshCw, Plus, ExternalLink, Pencil, Trash2 } from "lucide-react";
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
          <button className="btn-secondary" onClick={() => setAdd(true)}><Plus className="size-4" /> Add competitor</button>
          <button className="btn-primary" disabled={busy} onClick={() => run(() => api.post("/api/competitors/refresh"), "Refresh queued. Results appear in a few minutes.")}><RefreshCw className="size-4" /> Refresh research</button>
        </>} />
      {sum.data && (
        <div className="grid gap-4 md:grid-cols-3">
          <Card title="Coverage"><div className="text-3xl font-semibold">{sum.data.tracked}</div><p className="muted">schools tracked · {sum.data.withWebsite} websites · {sum.data.withInstagram} Instagram</p></Card>
          <Card title="Common content themes"><ul className="space-y-0.5 text-sm">{sum.data.topThemes.map((t: any) => <li key={t.theme}>{t.theme} <span className="text-slate-400">· {t.schools}</span></li>)}{!sum.data.topThemes.length && <li className="muted">No data yet</li>}</ul></Card>
          <Card title="Opportunities for us"><ul className="list-disc space-y-0.5 pl-4 text-sm">{sum.data.opportunities.map((o: string) => <li key={o}>{o}</li>)}{!sum.data.opportunities.length && <li className="muted">No data yet</li>}</ul></Card>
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
      <DesignBrief />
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
  const [editing, setEditing] = useState(false);
  return (
    <Modal open={!!id} onClose={() => { setEditing(false); onClose(); }} wide title={c?.name ?? "School"}>
      {!c ? <Loading /> : editing ? <EditCompetitor c={c} onDone={(changed) => { setEditing(false); if (changed === "deleted") { onSaved(); onClose(); } else if (changed) { q.reload(); onSaved(); } }} /> : (
        <div className="space-y-4 text-sm">
          {can("competitors:edit") && <div className="flex justify-end gap-2"><button className="btn-secondary" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit details</button></div>}
          <div className="grid gap-3 md:grid-cols-3">
            <div><div className="label">Instagram</div>{c.instagramUsername ? <a className="text-navy-700 underline" href={`https://www.instagram.com/${c.instagramUsername}/`} target="_blank" rel="noreferrer">@{c.instagramUsername}</a> : NA}{c.followers != null && <span className="text-slate-500"> · {c.followers.toLocaleString("en-IN")} followers</span>}</div>
            <div><div className="label">Facebook</div>{c.facebookUrl ? <a className="break-all text-navy-700 underline" href={c.facebookUrl} target="_blank" rel="noreferrer">{c.facebookUrl.replace(/^https?:\/\/(www\.)?/, "")}</a> : NA}</div>
            <div><div className="label">Website</div>{c.website ? <a className="break-all text-navy-700 underline" href={c.website} target="_blank" rel="noreferrer">{c.website.replace(/^https?:\/\//, "")}</a> : NA}</div>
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
          <TheirPosts id={c.id} />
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
  const empty = { name: "", instagramUsername: "", affiliation: "", website: "", facebookUrl: "", locality: "", address: "" };
  const [f, setF] = useState(empty);
  const [found, setFound] = useState<any>(null);
  const { busy, run } = useAction();
  const set = (k: keyof typeof empty) => (e: any) => setF({ ...f, [k]: e.target.value });
  const close = () => { setF(empty); setFound(null); onClose(); };
  const site = (u: string) => (!u ? "" : u.startsWith("http") ? u : `https://${u}`);
  return (
    <Modal open={open} onClose={close} wide title="Add a competitor school"
      footer={<><button className="btn-secondary" onClick={close}>Cancel</button>
        <button className="btn-secondary" disabled={busy || (!f.name && !f.instagramUsername && !f.affiliation && !f.website)} onClick={() => run(async () => {
          const r = await api.post("/api/competitors/lookup", f);
          setFound(r);
          setF((x) => ({ ...x, name: x.name || r.name || "", instagramUsername: x.instagramUsername || r.instagramUsername || "", affiliation: x.affiliation || r.cbseAffiliation || "", website: x.website || r.website || "", facebookUrl: x.facebookUrl || r.facebookUrl || "", locality: x.locality || r.locality || "", address: x.address || r.address || "" }));
        }, "Lookup finished: check the details")}>{busy ? "Looking up…" : "Look up details"}</button>
        <button className="btn-primary" disabled={busy || f.name.length < 2} onClick={() => run(async () => {
          const handle = f.instagramUsername.replace(/^@/, "").trim();
          await api.post("/api/competitors", {
            name: f.name, locality: f.locality || null, address: f.address || null, website: site(f.website), facebookUrl: site(f.facebookUrl),
            instagramUsername: handle || null, instagramUrl: handle ? `https://www.instagram.com/${handle}/` : "", cbseAffiliation: f.affiliation || null,
            affiliationVerified: !!found?.affiliationVerified && found?.cbseAffiliation === f.affiliation, followers: undefined,
            sources: (found?.sources ?? []).filter((s: any) => /^https?:\/\//.test(s.url)).map((s: any) => ({ url: s.url, title: s.what, accessedAt: new Date().toISOString() })),
            dataQuality: found?.affiliationVerified ? "partial" : "unverified",
          });
          onSaved(); close();
        }, "Added. Their posts are being read and analysed now.")}>Save and analyse</button></>}>
      <div className="space-y-3 text-sm">
        <p className="rounded bg-sky-50 p-2 text-xs text-sky-900">Type what you know: the school name, its Instagram handle, or its CBSE affiliation number. “Look up details” fills in the rest from CBSE SARAS, the school's website, Instagram and a web search. Check the details, then save: its posts are then read and analysed for design.</p>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="School name"><input className="input" value={f.name} onChange={set("name")} /></Field>
          <Field label="Instagram handle"><input className="input" value={f.instagramUsername} onChange={set("instagramUsername")} placeholder="@school_handle" /></Field>
          <Field label="CBSE affiliation number"><input className="input" inputMode="numeric" value={f.affiliation} onChange={set("affiliation")} placeholder="e.g. 330530" /></Field>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Website"><input className="input" value={f.website} onChange={set("website")} placeholder="https://" /></Field>
          <Field label="Facebook page"><input className="input" value={f.facebookUrl} onChange={set("facebookUrl")} placeholder="https://www.facebook.com/…" /></Field>
          <Field label="Locality"><input className="input" value={f.locality} onChange={set("locality")} /></Field>
          <Field label="Address"><input className="input" value={f.address} onChange={set("address")} /></Field>
        </div>
        {found && <div className="rounded-lg border border-slate-200 p-3 text-xs">
          {found.followers != null && <p><strong>Instagram followers:</strong> {found.followers.toLocaleString("en-IN")}</p>}
          {found.principal && <p><strong>Principal:</strong> {found.principal}{found.founded ? ` · founded ${found.founded}` : ""}{found.classesOffered ? ` · ${found.classesOffered}` : ""}</p>}
          {found.sources?.length > 0 && <div className="mt-1"><strong>Found from:</strong><ul className="list-disc pl-4">{found.sources.map((s: any, i: number) => <li key={i}>{s.what}{/^https?:/.test(s.url) && <> · <a className="text-navy-700 underline" href={s.url} target="_blank" rel="noreferrer">open</a></>}</li>)}</ul></div>}
          {found.candidates?.length > 1 && !found.affiliationVerified && <div className="mt-1"><strong>CBSE schools with this name:</strong> {found.candidates.map((c: any) => <button key={c.affiliation} className="mr-1 mt-1 rounded border px-1.5 py-0.5 hover:bg-slate-50" onClick={() => setF({ ...f, affiliation: c.affiliation })}>{c.name} · {c.district} · {c.affiliation}</button>)}</div>}
          {found.notes?.length > 0 && <ul className="mt-1 list-disc pl-4 text-amber-800">{found.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul>}
        </div>}
      </div>
    </Modal>
  );
}

function Swatches({ palette }: { palette?: { hex: string; share: number }[] }) {
  if (!palette?.length) return null;
  return <div className="flex h-3 overflow-hidden rounded">{palette.map((c) => <span key={c.hex} title={`${c.hex} · ${Math.round(c.share * 100)}%`} style={{ background: c.hex, flex: c.share }} />)}</div>;
}

function TheirPosts({ id }: { id: string }) {
  const q = useApi<any>(`/api/competitors/${id}/posts`);
  const { can } = useAuth();
  const { busy, run } = useAction();
  const posts = q.data?.posts ?? [];
  return (
    <div>
      <div className="mb-2 flex items-center justify-between"><div className="label mb-0">Their posts, analysed for design</div>
        {can("competitors:edit") && <button className="btn-secondary text-xs" disabled={busy} onClick={() => run(() => api.post(`/api/competitors/${id}/research`), "Reading their latest posts. Results appear in a few minutes.")}><RefreshCw className="size-3.5" /> Read their posts</button>}</div>
      {!q.data ? <Loading /> : !posts.length ? <p className="muted">No posts read yet. Needs their Instagram handle (a public Business or Creator account).</p> : (
        <div className="grid gap-2 md:grid-cols-3">{posts.map((p: any) => {
          const a = p.attributes ?? {};
          return <div key={p.id} className="rounded-lg border border-slate-200 p-2 text-xs">
            <div className="flex items-center justify-between"><Badge className="bg-slate-100">{p.platform === "FACEBOOK" ? "FB" : "IG"} · {p.mediaType.toLowerCase()}{p.slides ? ` · ${p.slides} slides` : ""}{p.durationSec ? ` · ${Math.round(p.durationSec)} s` : ""}</Badge>
              {p.permalink && <a href={p.permalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-navy-700 underline">open <ExternalLink className="size-3" /></a>}</div>
            <div className="mt-1 text-slate-500">{p.postedAt ? fmtIst(p.postedAt, { day: "2-digit", month: "short" }) : ""} · {p.likes ?? "?"} likes · {p.comments ?? "?"} comments{p.engagementRate != null && ` · ${(p.engagementRate * 100).toFixed(2)}%`}</div>
            <div className="my-1"><Swatches palette={p.palette} /></div>
            {a.designType ? <>
              <div><strong>{a.designType}</strong> · {a.layout}</div>
              <div className="text-slate-600">Text {a.textAmount} · {a.fontStyle} · {a.colourMood}</div>
              <div className="text-slate-600">People: {a.people} · {a.imageKind} · CTA: {a.ctaType}{a.contactShown ? " · contact shown" : ""}</div>
              {a.reelHook && <div className="text-slate-600">Hook: {a.reelHook} · pace {a.reelPace}</div>}
              <div className="mt-1 text-emerald-800">+ {a.whatWorks}</div>
              <div className="text-amber-800">− {a.weakness}</div>
              <div className="text-slate-400">Quality {a.quality}/5</div>
            </> : <div className="muted">{p.analyzedAt ? "Colours only (no picture-reading AI available)" : "Waiting for analysis"}</div>}
          </div>;
        })}</div>
      )}
    </div>
  );
}

function DesignBrief() {
  const q = useApi<any>("/api/competitors/design-brief");
  const { can } = useAuth();
  const { busy, run } = useAction();
  const b = q.data;
  return (
    <Card title="Design benchmark: how our posts beat theirs">
      {!b ? <p className="muted">Builds itself once competitors' posts have been read (weekly, or “Read their posts” on a school). New posts then follow it automatically.</p> : (
        <div className="space-y-3 text-sm">
          <p>{b.summary}</p>
          <div className="grid gap-4 md:grid-cols-3">
            <ListBlock title="What works for them" items={b.whatWorks} /><ListBlock title="Gaps we can own" items={b.gaps} /><ListBlock title="Rules our posts now follow" items={b.recommendations} />
          </div>
          <p className="text-xs text-slate-600">Headline ≤ {b.headlineMaxWords} words · text {b.textDensity} · preferred layouts {b.preferredLayouts?.join(", ") || "any"} · Reels about {b.reelTargetSeconds} s. {b.colourAdvice} {b.reelHookAdvice}</p>
          {b.stats?.commonColours?.length > 0 && <div><div className="label">Their most used colours</div><div className="flex gap-1">{b.stats.commonColours.map((h: string) => <span key={h} title={h} className="size-6 rounded border" style={{ background: h }} />)}</div></div>}
          {b.stats?.topPosts?.length > 0 && <div><div className="label">Their best performing posts</div><ul className="space-y-0.5 text-xs">{b.stats.topPosts.slice(0, 6).map((t: any, i: number) => <li key={i}><strong>{t.school}</strong> · {t.design ?? t.type} · {t.engagementPct}% engagement{t.permalink && <> · <a className="text-navy-700 underline" href={t.permalink} target="_blank" rel="noreferrer">open</a></>}</li>)}</ul></div>}
          <p className="text-xs text-slate-400">Based on {b.basedOnPosts} posts · updated {fmtIst(b.generatedAt, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}. Only design attributes are kept; their pictures and text are never copied.</p>
        </div>
      )}
      {can("competitors:edit") && <button className="btn-secondary mt-3 text-xs" disabled={busy} onClick={() => run(async () => { await api.post("/api/competitors/design-brief"); q.reload(); }, "Benchmark rebuilt")}><RefreshCw className="size-3.5" /> Rebuild now</button>}
    </Card>
  );
}

const LIST_FIELDS = [["facilities", "Facilities advertised"], ["contentThemes", "Content themes"], ["usps", "USPs"], ["strengths", "Strengths"], ["weaknesses", "Gaps in their marketing"], ["opportunities", "Our opportunities"]] as const;

function EditCompetitor({ c, onDone }: { c: any; onDone: (changed: boolean | "deleted") => void }) {
  const [f, setF] = useState<any>(() => ({
    name: c.name ?? "", locality: c.locality ?? "", address: c.address ?? "", distanceKm: c.distanceKm ?? "", website: c.website ?? "", facebookUrl: c.facebookUrl ?? "",
    instagramUsername: c.instagramUsername ?? "", cbseAffiliation: c.cbseAffiliation ?? "", affiliationVerified: !!c.affiliationVerified, classesOffered: c.classesOffered ?? "",
    admissionCampaigns: c.admissionCampaigns ?? "", postingFrequency: c.postingFrequency ?? "", engagementNotes: c.engagementNotes ?? "", brandingStyle: c.brandingStyle ?? "",
    dataQuality: c.dataQuality ?? "partial", ...Object.fromEntries(LIST_FIELDS.map(([k]) => [k, (c[k] ?? []).join("\n")])),
  }));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { busy, run } = useAction();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const url = (u: string) => (!u.trim() ? "" : /^https?:\/\//i.test(u.trim()) ? u.trim() : `https://${u.trim()}`);
  const save = () => run(async () => {
    const handle = f.instagramUsername.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").split(/[/?#]/)[0];
    const handlesChanged = handle !== (c.instagramUsername ?? "") || url(f.facebookUrl) !== (c.facebookUrl ?? "");
    await api.patch(`/api/competitors/${c.id}`, {
      name: f.name.trim(), locality: f.locality || null, address: f.address || null, distanceKm: f.distanceKm === "" ? null : +f.distanceKm,
      website: url(f.website), facebookUrl: url(f.facebookUrl), instagramUsername: handle || null, instagramUrl: handle ? `https://www.instagram.com/${handle}/` : "",
      cbseAffiliation: f.cbseAffiliation || null, affiliationVerified: f.affiliationVerified, classesOffered: f.classesOffered || null, admissionCampaigns: f.admissionCampaigns || null,
      postingFrequency: f.postingFrequency || null, engagementNotes: f.engagementNotes || null, brandingStyle: f.brandingStyle || null, dataQuality: f.dataQuality,
      ...Object.fromEntries(LIST_FIELDS.map(([k]) => [k, lines(f[k])])),
    });
    if (handlesChanged && (handle || f.facebookUrl)) await api.post(`/api/competitors/${c.id}/research`);
    onDone(true);
  }, handlesChanged() ? "Saved. Reading their posts with the new details." : "Saved");
  function handlesChanged() { return f.instagramUsername.replace(/^@/, "").trim() !== (c.instagramUsername ?? "") || url(f.facebookUrl) !== (c.facebookUrl ?? ""); }
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="School name"><input className="input" value={f.name} onChange={set("name")} /></Field>
        <Field label="Instagram handle"><input className="input" value={f.instagramUsername} onChange={set("instagramUsername")} placeholder="@handle" /></Field>
        <Field label="Facebook page"><input className="input" value={f.facebookUrl} onChange={set("facebookUrl")} placeholder="https://www.facebook.com/…" /></Field>
        <Field label="Website"><input className="input" value={f.website} onChange={set("website")} placeholder="https://" /></Field>
        <Field label="CBSE affiliation number"><input className="input" value={f.cbseAffiliation} onChange={set("cbseAffiliation")} /></Field>
        <Field label="Classes offered"><input className="input" value={f.classesOffered} onChange={set("classesOffered")} /></Field>
        <Field label="Locality"><input className="input" value={f.locality} onChange={set("locality")} /></Field>
        <Field label="Address"><input className="input" value={f.address} onChange={set("address")} /></Field>
        <Field label="Distance (km)"><input type="number" className="input" value={f.distanceKm} onChange={set("distanceKm")} /></Field>
        <Field label="Posting frequency"><input className="input" value={f.postingFrequency} onChange={set("postingFrequency")} /></Field>
        <Field label="Engagement"><input className="input" value={f.engagementNotes} onChange={set("engagementNotes")} /></Field>
        <Field label="Data quality"><select className="input" value={f.dataQuality} onChange={set("dataQuality")}><option value="verified">verified</option><option value="partial">partial</option><option value="unverified">unverified</option></select></Field>
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={f.affiliationVerified} onChange={(e) => setF({ ...f, affiliationVerified: e.target.checked })} /> CBSE affiliation checked on CBSE SARAS</label>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Admission campaigns"><textarea className="input" rows={2} value={f.admissionCampaigns} onChange={set("admissionCampaigns")} /></Field>
        <Field label="Branding style"><textarea className="input" rows={2} value={f.brandingStyle} onChange={set("brandingStyle")} /></Field>
        {LIST_FIELDS.map(([k, label]) => <Field key={k} label={`${label} (one per line)`}><textarea className="input" rows={3} value={f[k]} onChange={set(k)} /></Field>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        {!confirmDelete ? <button className="btn-ghost text-red-700" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /> Delete this school</button> : (
          <div className="flex items-center gap-2 rounded bg-red-50 p-2 text-red-800"><span>Stop tracking {c.name} and remove its analysed posts?</span>
            <button className="btn-primary bg-red-700 hover:bg-red-800" disabled={busy} onClick={() => run(async () => { await api.del(`/api/competitors/${c.id}`); onDone("deleted"); }, "School removed")}>Delete</button>
            <button className="btn-secondary" onClick={() => setConfirmDelete(false)}>Keep</button></div>
        )}
        <div className="flex gap-2"><button className="btn-secondary" onClick={() => onDone(false)}>Cancel</button><button className="btn-primary" disabled={busy || f.name.trim().length < 2} onClick={save}>Save</button></div>
      </div>
    </div>
  );
}
