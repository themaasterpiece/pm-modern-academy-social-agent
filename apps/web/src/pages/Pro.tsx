import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  Crown, Clapperboard, Film, Images, Image as ImageIcon, UserRound, Sparkles, Check, Loader2, AlertTriangle, Send, CalendarClock, Rocket,
  RotateCcw, XCircle, ShieldCheck, Eye, EyeOff, KeyRound, Save, ExternalLink, ChevronLeft, ChevronRight,
} from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi, toast } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst, fmtUsd, fromIstInput, toIstInput } from "../lib/format";
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, StatusBadge, Toggle } from "../components/ui";
import { MediaPicker } from "../components/MediaPicker";
import { Facebook, Instagram } from "../components/BrandIcons";

const FORMAT_ICON: Record<string, typeof Film> = {
  avatar_reel: UserRound, animated_reel: Sparkles, cinematic_reel: Film, photo_carousel_reel: Clapperboard, carousel: Images, photo_post: ImageIcon,
};
const STAGES = [
  { key: "prompt", label: "Production plan" },
  { key: "voice", label: "Voiceover" },
  { key: "media", label: "AI pictures / video" },
  { key: "render", label: "Edit & render" },
  { key: "ready", label: "Ready for approval" },
] as const;
const TONES = ["Warm and caring", "Proud and celebratory", "Informative", "Energetic", "Inspiring", "Festive"];

/** Shown instead of a Pro page on the Basic plan. */
function ProLocked({ status }: { status: any }) {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [requested, setRequested] = useState<string | null>(status?.requested ?? null);
  const [note, setNote] = useState("");
  const ask = () => run(async () => { const r = await api.post("/api/pro/request", { note: note || undefined }); setRequested(r.requested); }, "Request sent to the platform administrator");
  return (
    <div className="mx-auto max-w-2xl">
      <Card>
        <div className="flex items-start gap-4">
          <div className="rounded-xl bg-amber-100 p-3"><Crown className="size-7 text-amber-600" /></div>
          <div className="space-y-2">
            <h2 className="text-lg font-semibold">{status?.reason === "pro_ended" ? "Your Pro subscription has ended" : status?.reason === "org_expired" ? "Your account has expired" : "Pro Studio is part of the Pro plan"}</h2>
            {status?.reason === "pro_ended" && status.proUntil && <p className="text-sm text-red-700">Pro was paid up to {fmtIst(status.proUntil, { day: "2-digit", month: "short", year: "numeric" })}. Your posts and media are kept; ask the platform administrator to renew.</p>}
            <p className="text-sm text-slate-600">Pro makes studio-quality Reels and posts with premium AI: a talking presenter (avatar Reels), cinematic video, animated explainers, photo Reels with voiceover and subtitles, and designed carousels, all sent to your Approval Queue as usual.</p>
            <p className="text-sm">{status?.price != null ? <>Price: <strong>₹{status.price} per month</strong>, plus the AI usage on your own fal.ai account.</> : "Ask the platform administrator for the price."}</p>
            <p className="text-sm text-slate-600">Each organization subscribes separately. Your Basic features keep working as they are.</p>
            {status?.reason === "org_expired" ? null : can("users:manage") ? (
              requested ? <p className="rounded-lg bg-emerald-50 p-2.5 text-sm text-emerald-800" data-testid="pro-requested">Request sent on {fmtIst(requested)}. The platform administrator will switch Pro on for you.</p> : (
                <div className="space-y-2">
                  <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the administrator (optional)" maxLength={500} />
                  <button className="btn-primary" disabled={busy} onClick={ask} data-testid="pro-request"><Crown className="size-4" /> {status?.reason === "pro_ended" ? "Ask to renew Pro" : "Request Pro for our organization"}</button>
                </div>
              )
            ) : <p className="text-sm text-slate-600">Ask your organization's owner to request it.</p>}
          </div>
        </div>
      </Card>
    </div>
  );
}

function useProGate() {
  const status = useApi<any>("/api/pro/status");
  const { me } = useAuth();
  const unlocked = !!status.data?.active || !!me?.user.isSuperAdmin;
  return { status, unlocked };
}

function Gate({ children }: { children: ReactNode }) {
  const { status, unlocked } = useProGate();
  if (status.error) return <ErrorBox error={status.error} />;
  if (!status.data) return <Loading />;
  return unlocked ? <>{children}</> : <ProLocked status={status.data} />;
}

function PlanBadge({ status }: { status: any }) {
  return status?.active
    ? <Badge className="bg-amber-100 text-amber-900"><Crown className="mr-1 inline size-3" /> Pro{status.proUntil ? ` · until ${fmtIst(status.proUntil, { day: "2-digit", month: "short", year: "numeric" })}` : ""}</Badge>
    : <Badge className="bg-slate-100 text-slate-700">Basic plan (platform owner access)</Badge>;
}

// ───────────────────────── Create ─────────────────────────

export function ProStudio() {
  return <Gate><StudioInner /></Gate>;
}

function StudioInner() {
  const { status } = useProGate();
  const [params, setParams] = useSearchParams();
  const jobId = params.get("job");
  const s = status.data;
  const [format, setFormat] = useState("photo_carousel_reel");
  const [idea, setIdea] = useState("");
  const [channels, setChannels] = useState<string[]>(["FACEBOOK", "INSTAGRAM"]);
  const [tone, setTone] = useState(TONES[0]);
  const [language, setLanguage] = useState("en");
  const { busy, run } = useAction();
  const settings = useApi<any>("/api/pro/settings");
  const fmt = s?.formats?.find((f: any) => f.id === format);
  const blocked = !s?.canUse ? "Your organization's owner has not given you access to Pro Studio yet." : !s?.ready?.fal ? "Add your fal.ai key first (Pro providers & costs)." : format === "avatar_reel" && !s?.ready?.presenter ? "Avatar Reels need a presenter photo with written consent (Pro settings)." : format.endsWith("_reel") && !s?.ready?.voice ? "Voiceovers work best with Azure Speech (Settings → AI providers); a basic voice is used otherwise." : null;
  const hardBlock = !s?.canUse || !s?.ready?.fal || (format === "avatar_reel" && !s?.ready?.presenter);

  const start = () => run(async () => {
    const job = await api.post("/api/pro/jobs", { format, idea, channels, tone, language });
    setParams({ job: job.id });
  }, "Started. This takes 1–10 minutes; you can leave this page.");

  return (
    <div className="space-y-4">
      <PageHeader title="Pro Media & Reel Studio" subtitle="Premium AI Reels and posts. Every result goes to the Approval Queue first; nothing is posted without your approval." actions={<PlanBadge status={s} />} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card title="1. What to make">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Format">
              {s?.formats?.map((f: any) => {
                const Icon = FORMAT_ICON[f.id] ?? Film;
                const on = f.id === format;
                return (
                  <button key={f.id} role="radio" aria-checked={on} onClick={() => setFormat(f.id)} data-testid={`fmt-${f.id}`}
                    className={`rounded-xl border p-3 text-left transition ${on ? "border-navy-700 bg-navy-50 ring-2 ring-navy-200" : "border-slate-200 hover:border-slate-300"}`}>
                    <div className="flex items-center gap-2"><Icon className="size-4 text-navy-700" /><span className="text-sm font-semibold">{f.label}</span></div>
                    <div className="mt-1 text-xs text-slate-500">{f.description}</div>
                    <div className="mt-1.5 text-[11px] font-medium text-slate-600">{f.aspect} · about {fmtUsd(f.estimateUsd)}</div>
                  </button>
                );
              })}
            </div>
            <Field label="Topic or idea" hint="One or two sentences. Facts come only from your Brand Kit and approved facts; no dates or fees are invented.">
              <textarea className="input min-h-24" value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="e.g. Why our smart classrooms help children understand science faster" data-testid="pro-idea" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Channels">
                <div className="flex gap-3 pt-1.5">
                  {[["FACEBOOK", Facebook, "Facebook"], ["INSTAGRAM", Instagram, "Instagram"]].map(([k, Icon, label]: any) => (
                    <label key={k} className="flex items-center gap-1.5 text-sm">
                      <input type="checkbox" checked={channels.includes(k)} onChange={(e) => setChannels(e.target.checked ? [...channels, k] : channels.filter((c) => c !== k))} />
                      <Icon className="size-4" /> {label}
                    </label>
                  ))}
                </div>
              </Field>
              <Field label="Tone"><select className="input" value={tone} onChange={(e) => setTone(e.target.value)}>{TONES.map((t) => <option key={t}>{t}</option>)}</select></Field>
              <Field label="Language"><select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}><option value="en">English</option><option value="hi">Hindi</option><option value="hinglish">Hinglish</option></select></Field>
            </div>
            {format.endsWith("_reel") && settings.data && (
              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                Voice: <strong>{language === "hi" ? settings.data.voiceHi : settings.data.voiceEn}</strong>
                {format === "avatar_reel" && <> · Presenter: <strong>{settings.data.presenterMediaId && settings.data.presenterConsent ? settings.data.presenterName || "set" : "not set"}</strong></>}
                {" "}· Subtitles {settings.data.subtitles ? "on" : "off"} · Logo {settings.data.watermark ? "on" : "off"} · <Link className="underline" to="/pro/settings">change</Link>
              </div>
            )}
            {blocked && <div className={`flex items-start gap-2 rounded-lg p-2.5 text-sm ${hardBlock ? "bg-amber-50 text-amber-900" : "bg-sky-50 text-sky-900"}`}><AlertTriangle className="mt-0.5 size-4 shrink-0" /><span>{blocked} {hardBlock && s?.canUse && <Link className="underline" to={!s?.ready?.fal ? "/pro/providers" : "/pro/settings"}>Set it up</Link>}</span></div>}
            <div className="flex flex-wrap items-center gap-3">
              <button className="btn-primary" disabled={busy || hardBlock || idea.trim().length < 5 || !channels.length} onClick={start} data-testid="pro-generate">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Generate
              </button>
              <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-900" data-testid="pro-estimate">Estimated cost: {fmtUsd(fmt?.estimateUsd ?? 0)}</span>
              {s?.ready?.falCapUsd != null && <span className="text-xs text-slate-500">Monthly fal.ai limit ${s.ready.falCapUsd}</span>}
            </div>
            <p className="text-xs text-slate-500">AI people and places are illustrations, never presented as your real students, staff or events. The final cost is shown on the job.</p>
          </div>
        </Card>
        <div>{jobId ? <JobPanel id={jobId} /> : <Card title="2. Progress and preview"><Empty>Your job's progress and a phone preview appear here. Past jobs are under <Link className="underline" to="/pro/jobs">Jobs & renders</Link>.</Empty></Card>}</div>
      </div>
    </div>
  );
}

function Tracker({ job }: { job: any }) {
  const idx = job.stage === "failed" ? -1 : STAGES.findIndex((x) => x.key === job.stage);
  const done = job.tasks?.filter((t: any) => t.state === "done").length ?? 0;
  return (
    <ol className="grid grid-cols-5 gap-1" data-testid="pro-tracker">
      {STAGES.map((st, i) => {
        const state = job.status === "ready" || i < idx ? "done" : i === idx ? (job.status === "running" ? "active" : "stopped") : "todo";
        return (
          <li key={st.key} className="text-center">
            <div className={`mx-auto mb-1 flex size-8 items-center justify-center rounded-full text-xs font-semibold ${state === "done" ? "bg-emerald-600 text-white" : state === "active" ? "bg-navy-700 text-white" : state === "stopped" ? "bg-red-600 text-white" : "bg-slate-200 text-slate-500"}`}>
              {state === "done" ? <Check className="size-4" /> : state === "active" ? <Loader2 className="size-4 animate-spin" /> : i + 1}
            </div>
            <div className="text-[11px] leading-tight text-slate-600">{st.label}{st.key === "media" && job.tasks?.length ? <><br />{done}/{job.tasks.length}</> : null}</div>
          </li>
        );
      })}
    </ol>
  );
}

function JobPanel({ id }: { id: string }) {
  const [poll, setPoll] = useState(4000);
  const q = useApi<any>(`/api/pro/jobs/${id}`, { refreshMs: poll });
  const job = q.data;
  useEffect(() => { if (job && job.status !== "running") setPoll(0); else setPoll(4000); }, [job?.status]);
  const { busy, run } = useAction();
  if (q.error) return <ErrorBox error={q.error} />;
  if (!job) return <Loading />;
  return (
    <div className="space-y-4">
      <Card title={<span className="flex items-center gap-2">2. {job.spec?.title || job.idea.slice(0, 60)} <StatusBadge status={job.status === "ready" ? "READY" : job.status.toUpperCase()} /></span>}
        actions={<span className="text-xs text-slate-500">Est. {fmtUsd(job.estimateUsd)} · spent {fmtUsd(job.costUsd)}</span>}>
        <Tracker job={job} />
        {job.error && <div className="mt-3 rounded-lg bg-red-50 p-2.5 text-sm text-red-800">{job.error}</div>}
        <div className="mt-3 flex gap-2">
          {job.status === "running" && <button className="btn-ghost text-xs" disabled={busy} onClick={() => run(async () => { await api.post(`/api/pro/jobs/${id}/cancel`); q.reload(); }, "Cancelled")}><XCircle className="size-4" /> Cancel</button>}
          {["failed", "cancelled"].includes(job.status) && <button className="btn-secondary text-xs" disabled={busy} onClick={() => run(async () => { await api.post(`/api/pro/jobs/${id}/retry`); setPoll(4000); q.reload(); }, "Retrying from where it stopped")}><RotateCcw className="size-4" /> Retry</button>}
        </div>
        {job.status === "running" && job.tasks?.some((t: any) => t.mediaUrl) && (
          <div className="mt-3 flex gap-2 overflow-x-auto">{job.tasks.filter((t: any) => t.mediaUrl).map((t: any) => t.kind === "image" || t.kind === "keyframe"
            ? <img key={t.id} src={t.mediaUrl} alt="" className="h-24 rounded-md" /> : <video key={t.id} src={t.mediaUrl} className="h-24 rounded-md" muted />)}</div>
        )}
      </Card>
      {job.post && <PostEditor job={job} reload={q.reload} />}
    </div>
  );
}

/** Phone-sized preview: a Reel with an optional safe-zone overlay, or swipeable cards. */
function PhonePreview({ post, caption, channel }: { post: any; caption: string; channel: "INSTAGRAM" | "FACEBOOK" }) {
  const [safe, setSafe] = useState(true);
  const [i, setI] = useState(0);
  const media = post.media ?? [];
  const reel = post.format === "REEL";
  const cur = media[Math.min(i, media.length - 1)];
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative w-[270px] overflow-hidden rounded-[2rem] border-8 border-slate-900 bg-black shadow-xl" style={{ aspectRatio: "9 / 19.5" }}>
        <div className="absolute inset-0 flex items-center justify-center">
          {reel && cur ? <video src={cur.url} className="h-full w-full object-cover" controls playsInline loop data-testid="pro-preview-video" />
            : cur ? (
              <div className="w-full bg-white">
                <div className="flex items-center gap-2 px-2 py-1.5 text-[10px] font-semibold"><span className="size-5 rounded-full bg-slate-300" /> {channel === "INSTAGRAM" ? "Instagram" : "Facebook"}</div>
                <div className="relative w-full overflow-hidden" style={{ aspectRatio: "4 / 5" }}>
                  <div className="flex h-full snap-x snap-mandatory overflow-x-auto" onScroll={(e) => setI(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))} data-testid="pro-cards">
                    {media.map((m: any) => <img key={m.id} src={m.url} alt={post.altText ?? ""} className="h-full w-full shrink-0 snap-center object-cover" />)}
                  </div>
                  {media.length > 1 && <span className="absolute right-1.5 top-1.5 rounded-full bg-black/60 px-1.5 text-[10px] text-white">{i + 1}/{media.length}</span>}
                </div>
                {media.length > 1 && <div className="flex justify-center gap-1 py-1">{media.map((m: any, k: number) => <span key={m.id} className={`size-1.5 rounded-full ${k === i ? "bg-sky-500" : "bg-slate-300"}`} />)}</div>}
                <p className="line-clamp-4 px-2 pb-2 text-[10px] leading-snug text-slate-800 whitespace-pre-line">{caption}</p>
              </div>
            ) : <span className="text-xs text-slate-400">No media</span>}
        </div>
        {reel && safe && (
          <>
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[11.5%] bg-red-500/25 ring-1 ring-red-400" title="Top: covered by the camera/notch and Reels header" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[23%] bg-red-500/25 ring-1 ring-red-400" title="Bottom: covered by caption, audio and buttons" />
            <div className="pointer-events-none absolute bottom-[23%] right-0 top-[11.5%] w-[14%] bg-red-500/15" title="Right: like, comment and share buttons" />
          </>
        )}
      </div>
      <div className="flex items-center gap-2 text-xs">
        {!reel && media.length > 1 && <><button className="btn-ghost p-1" aria-label="Previous card" onClick={() => setI(Math.max(0, i - 1))}><ChevronLeft className="size-4" /></button><button className="btn-ghost p-1" aria-label="Next card" onClick={() => setI(Math.min(media.length - 1, i + 1))}><ChevronRight className="size-4" /></button></>}
        {reel && <button className="btn-ghost text-xs" onClick={() => setSafe(!safe)} data-testid="pro-safe-toggle">{safe ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />} Safe zones {safe ? "on" : "off"}</button>}
      </div>
    </div>
  );
}

function PostEditor({ job, reload }: { job: any; reload: () => void }) {
  const post = job.post;
  const { can } = useAuth();
  const nav = useNavigate();
  const [channel, setChannel] = useState<"INSTAGRAM" | "FACEBOOK">(post.platforms.includes("INSTAGRAM") ? "INSTAGRAM" : "FACEBOOK");
  const [f, setF] = useState({ captionInstagram: post.captionInstagram ?? "", captionFacebook: post.captionFacebook ?? "", hashtags: (post.hashtags ?? []).join(" "), firstComment: post.firstComment ?? "", altText: post.altText ?? "" });
  const [when, setWhen] = useState(toIstInput(post.scheduledAt ?? new Date(Date.now() + 3 * 3600_000)));
  const [schedOpen, setSchedOpen] = useState(false);
  const { busy, run } = useAction();
  const issues: string[] = (post.safetyNotes as any)?.metaSpec?.issues ?? [];
  const warnings: string[] = (post.safetyNotes as any)?.metaSpec?.warnings ?? [];
  const flagged = post.safetyStatus === "flagged";
  const igLen = useMemo(() => f.captionInstagram.length + (f.hashtags ? f.hashtags.length + 2 : 0), [f]);
  const editable = ["PENDING_APPROVAL", "DRAFT", "REJECTED", "APPROVED", "SCHEDULED"].includes(post.status);

  const save = () => run(async () => {
    await api.patch(`/api/posts/${post.id}`, { captionInstagram: f.captionInstagram, captionFacebook: f.captionFacebook, hashtags: f.hashtags.split(/[\s,]+/).filter(Boolean), firstComment: f.firstComment || null, altText: f.altText || null });
    await api.post(`/api/pro/jobs/${job.id}/validate`);
    reload();
  }, "Saved");
  const approveAt = (iso: string) => run(async () => {
    let override = false;
    if (flagged) { if (!window.confirm("This post has review flags. Approve anyway?")) return; override = true; }
    await api.post(`/api/posts/${post.id}/approve`, { scheduledAt: iso, overrideFlags: override });
    setSchedOpen(false); reload();
  }, "Approved and scheduled");
  const publishNow = () => run(async () => {
    if (!window.confirm("Publish this to the school's real accounts now (or at the next posting hour)?")) return;
    const r = await api.post(`/api/posts/${post.id}/publish-now`);
    if (r?.notice) toast(r.notice, "info");
    reload();
  }, "Sent for publishing");

  return (
    <Card title="3. Preview, edit and send" actions={<StatusBadge status={post.status} />}>
      <div className="grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <div className="mb-2 flex justify-center gap-1">
            {post.platforms.map((p: "INSTAGRAM" | "FACEBOOK") => <button key={p} className={`btn px-2 py-1 text-xs ${channel === p ? "bg-navy-800 text-white" : "bg-slate-100"}`} onClick={() => setChannel(p)}>{p === "INSTAGRAM" ? "Instagram" : "Facebook"}</button>)}
          </div>
          <PhonePreview post={post} channel={channel} caption={channel === "INSTAGRAM" ? `${f.captionInstagram}\n\n${f.hashtags}` : f.captionFacebook} />
        </div>
        <div className="space-y-3">
          {(issues.length > 0 || warnings.length > 0) && (
            <div className={`rounded-lg p-2.5 text-xs ${issues.length ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
              <div className="mb-1 flex items-center gap-1 font-semibold"><ShieldCheck className="size-3.5" /> Meta format check</div>
              <ul className="list-disc pl-4">{[...issues, ...warnings].map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          )}
          {post.platforms.includes("INSTAGRAM") && <Field label={`Instagram caption (${igLen}/2200 with hashtags)`}><textarea className="input min-h-28" disabled={!editable} value={f.captionInstagram} onChange={(e) => setF({ ...f, captionInstagram: e.target.value })} /></Field>}
          {post.platforms.includes("FACEBOOK") && <Field label="Facebook caption"><textarea className="input min-h-24" disabled={!editable} value={f.captionFacebook} onChange={(e) => setF({ ...f, captionFacebook: e.target.value })} /></Field>}
          <Field label="Hashtags" hint="Facebook uses the first 5."><input className="input" disabled={!editable} value={f.hashtags} onChange={(e) => setF({ ...f, hashtags: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="First comment" hint="Posted as a comment right after publishing."><textarea className="input min-h-16" disabled={!editable} value={f.firstComment} onChange={(e) => setF({ ...f, firstComment: e.target.value })} /></Field>
            <Field label="Alt text" hint="Describes the picture for screen readers (Instagram)."><textarea className="input min-h-16" disabled={!editable} value={f.altText} onChange={(e) => setF({ ...f, altText: e.target.value })} /></Field>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {editable && <button className="btn-secondary" disabled={busy} onClick={save}><Save className="size-4" /> Save edits</button>}
            <button className="btn-secondary" onClick={() => nav("/approvals")} title="The post is already in the Approval Queue"><Send className="size-4" /> {post.status === "PENDING_APPROVAL" ? "Open Approval Queue" : "Approval Queue"}</button>
            {can("content:approve") && ["PENDING_APPROVAL", "REJECTED", "APPROVED", "SCHEDULED"].includes(post.status) && <button className="btn-primary" disabled={busy || post.safetyStatus === "blocked"} onClick={() => setSchedOpen(true)}><CalendarClock className="size-4" /> Approve & schedule</button>}
            {can("content:publish") && ["PENDING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED"].includes(post.status) && <button className="btn bg-emerald-600 text-white hover:bg-emerald-700" disabled={busy || post.safetyStatus === "blocked" || issues.length > 0} onClick={publishNow}><Rocket className="size-4" /> Publish now</button>}
          </div>
        </div>
      </div>
      <Modal open={schedOpen} onClose={() => setSchedOpen(false)} title="Approve and schedule"
        footer={<><button className="btn-secondary" onClick={() => setSchedOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy || !when} onClick={() => approveAt(fromIstInput(when))}>Approve</button></>}>
        <Field label="Publish at (IST)" hint="Posting hours are 7 AM to 9 PM."><input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
      </Modal>
    </Card>
  );
}

// ───────────────────────── Jobs ─────────────────────────

export function ProJobs() {
  return <Gate><JobsInner /></Gate>;
}

function JobsInner() {
  const q = useApi<any[]>("/api/pro/jobs", { refreshMs: 15_000 });
  return (
    <div className="space-y-4">
      <PageHeader title="Jobs & renders" subtitle="Every Pro job with its stage and cost. Open one to preview, edit and approve." />
      <Card pad={false}>{q.error ? <ErrorBox error={q.error} /> : !q.data ? <Loading /> : !q.data.length ? <Empty>No Pro jobs yet. <Link className="underline" to="/pro">Create one</Link>.</Empty> : (
        <table className="table">
          <thead><tr><th>Started</th><th>Format</th><th>Idea</th><th>Stage</th><th>Cost</th><th></th></tr></thead>
          <tbody>{q.data.map((j) => (
            <tr key={j.id}>
              <td className="whitespace-nowrap text-xs">{fmtIst(j.createdAt)}</td>
              <td className="text-xs">{j.format.replace(/_/g, " ")}</td>
              <td className="max-w-md text-sm">{j.idea}{j.error && <div className="text-xs text-red-700">{j.error}</div>}</td>
              <td><StatusBadge status={j.status === "running" ? j.stage.toUpperCase() : j.status.toUpperCase()} /></td>
              <td className="whitespace-nowrap text-xs">{fmtUsd(j.costUsd)} <span className="text-slate-400">/ est. {fmtUsd(j.estimateUsd)}</span></td>
              <td><Link className="btn-secondary px-2 py-1 text-xs" to={`/pro?job=${j.id}`}>Open</Link></td>
            </tr>
          ))}</tbody>
        </table>
      )}</Card>
    </div>
  );
}

// ───────────────────────── Providers & costs ─────────────────────────

export function ProProviders() {
  return <Gate><ProvidersInner /></Gate>;
}

function ProvidersInner() {
  const q = useApi<any>("/api/pro/providers");
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [key, setKey] = useState("");
  const [cap, setCap] = useState("10");
  const [prices, setPrices] = useState<Record<string, string> | null>(null);
  const [skey, setSkey] = useState("");
  const [scap, setScap] = useState("2");
  useEffect(() => { if (q.data && !prices) setPrices(Object.fromEntries(Object.entries(q.data.prices).map(([k, v]) => [k, String(v)]))); }, [q.data]);
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data;
  const addKey = () => run(async () => {
    await api.post("/api/providers", { capability: "video", provider: "fal_video", label: "fal.ai (Pro Studio)", apiKey: key.trim(), isFree: false, allowPaid: true, monthlyCostLimitUsd: Number(cap) || 10, extra: { proOnly: "true" } });
    setKey(""); q.reload();
  }, "fal.ai key saved");
  const addSarvam = () => run(async () => {
    await api.post("/api/providers", { capability: "voice", provider: "sarvam", label: "Sarvam Bulbul (voiceovers)", apiKey: skey.trim(), model: "bulbul:v4-flash", isFree: false, allowPaid: true, monthlyCostLimitUsd: Number(scap) || 2 });
    setSkey(""); q.reload();
  }, "Sarvam key saved");
  const savePrices = () => run(async () => {
    await api.patch("/api/pro/settings", { prices: Object.fromEntries(Object.entries(prices ?? {}).map(([k, v]) => [k, Number(v)])) });
    q.reload();
  }, "Prices saved");
  const LABEL: Record<string, string> = { imageEach: "Picture (each)", cinematicPerSec: "Cinematic video (per second)", imageToVideoPerSec: "Animated video (per second)", avatarPerSec: "Avatar presenter (per second)" };
  return (
    <div className="space-y-4">
      <PageHeader title="Pro providers & costs" subtitle="Pro uses fal.ai, one account that runs the best image and video models (FLUX.2, Kling 3, Veo 3.1, OmniHuman 1.5). Usage is billed by fal.ai to your own account, never silently: every job shows its estimate first and stops at your monthly limit." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Your fal.ai key">
          {d.configured.length ? (
            <ul className="space-y-2 text-sm">{d.configured.map((r: any) => (
              <li key={r.id} className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5">
                <span><KeyRound className="mr-1 inline size-4" /> {r.label} {r.organizationId ? "" : <Badge className="bg-slate-100">shared</Badge>}</span>
                <span className="text-xs text-slate-600">{r.hasKey ? "key saved" : "no key"} · {r.allowPaid ? "paid use allowed" : <span className="text-red-700">paid use not allowed</span>} · limit {r.monthlyCostLimitUsd != null ? `$${r.monthlyCostLimitUsd}/month` : "none"}</span>
              </li>
            ))}</ul>
          ) : <p className="text-sm text-slate-600">No fal.ai key yet.</p>}
          {can("providers:manage") && (
            <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3">
              <div className="text-sm font-medium">Add a fal.ai key</div>
              <ol className="list-decimal pl-5 text-xs text-slate-600">
                <li>Sign in at <a className="underline" href="https://fal.ai/dashboard/keys" target="_blank" rel="noreferrer">fal.ai/dashboard/keys <ExternalLink className="inline size-3" /></a> and add credit.</li>
                <li>Create a key and paste it here. It is stored encrypted and only used by Pro Studio.</li>
              </ol>
              <input className="input font-mono" type="password" autoComplete="off" placeholder="fal.ai key" value={key} onChange={(e) => setKey(e.target.value)} />
              <div className="flex items-end gap-2">
                <Field label="Monthly limit (USD)"><input className="input w-28" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))} /></Field>
                <button className="btn-primary" disabled={busy || key.trim().length < 8} onClick={addKey}>Save key</button>
              </div>
              <p className="text-xs text-slate-500">To change the limit or remove a key later: Settings → AI providers.</p>
            </div>
          )}
        </Card>
        <Card title="This month">
          <div className="mb-3 text-3xl font-semibold" data-testid="pro-spend">{fmtUsd(d.spend.monthUsd)}</div>
          {d.spend.byModel.length ? (
            <table className="table"><thead><tr><th>Model</th><th>Calls</th><th>Cost</th></tr></thead>
              <tbody>{d.spend.byModel.map((m: any) => <tr key={m.model}><td className="font-mono text-xs">{m.model}</td><td>{m.calls}</td><td>{fmtUsd(m.usd)}</td></tr>)}</tbody></table>
          ) : <p className="text-sm text-slate-500">No Pro usage this month.</p>}
          <p className="mt-2 text-xs text-slate-500">Jobs: {Object.entries(d.spend.jobs).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}.</p>
        </Card>
      </div>
      <Card title="Voiceovers: Sarvam Bulbul (Indian voices)">
        <p className="text-sm text-slate-600">The most natural Hindi, Hinglish and Indian-English voices. ₹20 per 10,000 characters with Bulbul v4 Flash, about ₹1 per Reel; ₹100 free credit at signup. Without it, Pro uses Azure Speech (free).</p>
        {(d.voice ?? []).length ? (
          <ul className="mt-2 space-y-2 text-sm">{d.voice.map((r: any) => (
            <li key={r.id} className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5">
              <span><KeyRound className="mr-1 inline size-4" /> {r.label}</span>
              <span className="text-xs text-slate-600">{r.hasKey ? "key saved" : "no key"} · {r.allowPaid ? "paid use allowed" : <span className="text-red-700">paid use not allowed</span>} · limit {r.monthlyCostLimitUsd != null ? `$${r.monthlyCostLimitUsd}/month` : "none"}</span>
            </li>
          ))}</ul>
        ) : can("providers:manage") && (
          <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3">
            <ol className="list-decimal pl-5 text-xs text-slate-600">
              <li>Sign up at <a className="underline" href="https://dashboard.sarvam.ai/" target="_blank" rel="noreferrer">dashboard.sarvam.ai <ExternalLink className="inline size-3" /></a> and create an API key.</li>
              <li>Paste it here. It is stored encrypted.</li>
            </ol>
            <input className="input font-mono" type="password" autoComplete="off" placeholder="Sarvam API key" value={skey} onChange={(e) => setSkey(e.target.value)} />
            <div className="flex items-end gap-2">
              <Field label="Monthly limit (USD)"><input className="input w-28" inputMode="decimal" value={scap} onChange={(e) => setScap(e.target.value.replace(/[^0-9.]/g, ""))} /></Field>
              <button className="btn-primary" disabled={busy || skey.trim().length < 10} onClick={addSarvam}><Save className="size-4" /> Save key</button>
            </div>
          </div>
        )}
      </Card>
      <Card title="Prices used for estimates" actions={can("settings:edit") && <button className="btn-secondary text-xs" disabled={busy} onClick={savePrices}><Save className="size-4" /> Save prices</button>}>
        <p className="mb-3 text-xs text-slate-500">Models chosen from the list in Pro settings always use their own fal.ai list price. These figures apply only to an "Other" model you typed in; the real charge is on your fal.ai bill.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {prices && Object.keys(LABEL).map((k) => <Field key={k} label={LABEL[k]}><input className="input" inputMode="decimal" value={prices[k] ?? ""} onChange={(e) => setPrices({ ...prices, [k]: e.target.value.replace(/[^\d.]/g, "") })} /></Field>)}
        </div>
      </Card>
      <Card title="Models Pro can use">
        <div className="grid gap-3 sm:grid-cols-2">{d.catalog.map((c: any) => (
          <div key={c.provider} className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="font-medium">{c.name}</div>
            <div className="text-xs text-slate-500">{c.costHint}</div>
            <div className="mt-1 flex flex-wrap gap-1">{Object.values(c.models ?? {}).flat().map((m: any) => <code key={m} className="rounded bg-slate-100 px-1 text-[11px]">{m}</code>)}</div>
          </div>
        ))}</div>
        <p className="mt-2 text-xs text-slate-500">Which model each format uses is set in <Link className="underline" to="/pro/settings">Pro settings</Link>.</p>
      </Card>
    </div>
  );
}

// ───────────────────────── Settings ─────────────────────────

export function ProSettings() {
  return <Gate><SettingsInner /></Gate>;
}

function SettingsInner() {
  const q = useApi<any>("/api/pro/settings");
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [f, setF] = useState<any>(null);
  const [pick, setPick] = useState(false);
  const [portrait, setPortrait] = useState<string | null>(null);
  useEffect(() => { if (q.data && !f) { setF(q.data); setPortrait(q.data.presenterUrl); } }, [q.data]);
  if (q.error) return <ErrorBox error={q.error} />;
  if (!f) return <Loading />;
  const save = () => run(async () => { const { presenterUrl: _u, ...body } = f; const r = await api.patch("/api/pro/settings", body); setF(r); q.reload(); window.dispatchEvent(new Event("pmma:pro-auto")); }, "Pro settings saved");
  const ro = !can("settings:edit");
  return (
    <div className="space-y-4">
      <PageHeader title="Pro settings" subtitle="Presenter, voices, subtitles and the models each format uses." actions={!ro && <button className="btn-primary" disabled={busy} onClick={save}><Save className="size-4" /> Save</button>} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Presenter (avatar Reels)">
          <div className="flex gap-4">
            <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100">{portrait ? <img src={portrait} alt="Presenter" className="h-full w-full object-cover" /> : <UserRound className="size-10 text-slate-400" />}</div>
            <div className="space-y-2">
              <button className="btn-secondary text-xs" disabled={ro} onClick={() => setPick(true)}>Choose portrait from Media Library</button>
              <Field label="Presenter's name"><input className="input" disabled={ro} value={f.presenterName} onChange={(e) => setF({ ...f, presenterName: e.target.value })} placeholder="e.g. Principal" /></Field>
            </div>
          </div>
          <label className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 p-2.5 text-sm text-amber-900">
            <input type="checkbox" className="mt-1" disabled={ro} checked={f.presenterConsent} onChange={(e) => setF({ ...f, presenterConsent: e.target.checked })} />
            <span>I have this adult's <strong>written consent</strong> to make AI videos of them speaking for the school's social media. (Never use a student's photo.)</span>
          </label>
        </Card>
        <Card title="Voice and finish">
          <Field label="Voiceover" hint={f.sarvamReady ? "Sarvam is set up." : "Sarvam isn't set up yet, so Azure is used. Add a Sarvam key in Pro providers & costs."}>
            <select className="input" disabled={ro} value={f.voiceProvider} onChange={(e) => setF({ ...f, voiceProvider: e.target.value })} data-testid="pro-voice-provider">
              <option value="auto">Best available: Sarvam Bulbul, else Azure (recommended)</option>
              <option value="sarvam">Sarvam Bulbul: ₹20 per 10,000 characters, about ₹1 a Reel</option>
              <option value="azure">Azure Speech: free up to 0.5 million characters a month</option>
            </select>
          </Field>
          {f.voiceProvider !== "azure" && (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label="Sarvam model"><select className="input" disabled={ro} value={f.sarvamModel} onChange={(e) => setF({ ...f, sarvamModel: e.target.value })}>
                <option value="bulbul:v4-flash">Bulbul v4 Flash: ₹20 / 10,000 chars (newest)</option>
                <option value="bulbul:v3">Bulbul v3: ₹30 / 10,000 chars</option>
              </select></Field>
              <Field label="English voice (Sarvam)"><VoicePick ro={ro} value={f.sarvamVoiceEn} list={f.sarvamVoices?.en ?? []} onChange={(v) => setF({ ...f, sarvamVoiceEn: v })} /></Field>
              <Field label="Hindi voice (Sarvam)"><VoicePick ro={ro} value={f.sarvamVoiceHi} list={f.sarvamVoices?.hi ?? []} onChange={(v) => setF({ ...f, sarvamVoiceHi: v })} /></Field>
            </div>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="English voice (Azure, fallback)"><input className="input" disabled={ro} value={f.voiceEn} onChange={(e) => setF({ ...f, voiceEn: e.target.value })} /></Field>
            <Field label="Hindi voice (Azure, fallback)"><input className="input" disabled={ro} value={f.voiceHi} onChange={(e) => setF({ ...f, voiceHi: e.target.value })} /></Field>
          </div>
          <div className="mt-3 space-y-2">
            <Toggle checked={f.subtitles} disabled={ro} onChange={(v) => setF({ ...f, subtitles: v })} label="Burn in subtitles (2–4 words at a time)" />
            <Toggle checked={f.watermark} disabled={ro} onChange={(v) => setF({ ...f, watermark: v })} label="School logo on Reels" />
            <Toggle checked={f.campusPhotos} disabled={ro} onChange={(v) => setF({ ...f, campusPhotos: v })} label="Use the school's own campus photos where a scene shows the school itself (building, classrooms, labs, grounds); AI everywhere else" />
          </div>
          <Field label={`Background music level: ${Math.round(f.musicVolume * 100)}%`} hint="Music = audio in the Media Library tagged “music” (licensed tracks only). It is lowered automatically under the voice.">
            <input type="range" min={0} max={0.5} step={0.02} disabled={ro} value={f.musicVolume} onChange={(e) => setF({ ...f, musicVolume: Number(e.target.value) })} className="w-full" />
          </Field>
        </Card>
      </div>
      <AutoPlanCard f={f} setF={setF} ro={ro} />
      <Card title="Models (fal.ai)">
        <p className="mb-3 text-xs text-slate-500">fal.ai list prices. Video is charged per second of footage made; a Reel uses about 15 seconds of cinematic or animated footage, or 15–30 seconds of avatar.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {([["image", "Pictures and keyframes"], ["cinematic", "Cinematic Reel (text to video)"], ["imageToVideo", "Animated Reel (picture to video)"], ["avatar", "Avatar presenter (talking photo)"]] as const).map(([k, label]) => (
            <ModelPick key={k} label={label} ro={ro} value={f.models[k]} options={f.modelCatalog?.[k] ?? []} onChange={(v) => setF({ ...f, models: { ...f.models, [k]: v } })} />
          ))}
        </div>
      </Card>
      <MediaPicker open={pick} onClose={() => setPick(false)} onPick={(m) => { setPortrait(m.url); setF({ ...f, presenterMediaId: m.id }); }} />
    </div>
  );
}

/** Model dropdown with each model's price (per picture, or per second and per minute of video). */
function ModelPick({ label, value, options, onChange, ro }: { label: string; value: string; options: any[]; onChange: (v: string) => void; ro: boolean }) {
  const known = options.find((o) => o.id === value);
  const [other, setOther] = useState(!known && !!value);
  const perReel = (o: any) => (o.unit === "image" ? "" : ` · about $${(o.price * 15).toFixed(2)} per 15 s of footage`);
  return (
    <Field label={label}>
      <select className="input" disabled={ro} value={other ? "__other" : value} onChange={(e) => { if (e.target.value === "__other") setOther(true); else { setOther(false); onChange(e.target.value); } }}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label} · {o.priceText}{o.recommended ? " · recommended" : ""}</option>)}
        <option value="__other">Other fal.ai model (type its id; priced from Pro providers & costs)</option>
      </select>
      {other ? <input className="input mt-2 font-mono text-xs" disabled={ro} value={value} placeholder="fal-ai/…" onChange={(e) => onChange(e.target.value)} />
        : known && <p className="mt-1 text-xs text-slate-500">{known.quality}{perReel(known)}</p>}
    </Field>
  );
}

/** Sarvam voice dropdown (or any other speaker id). */
function VoicePick({ value, list, onChange, ro }: { value: string; list: [string, string][]; onChange: (v: string) => void; ro: boolean }) {
  const known = list.some(([id]) => id === value);
  return (
    <>
      <select className="input" disabled={ro} value={known ? value : "__other"} onChange={(e) => onChange(e.target.value === "__other" ? "" : e.target.value)}>
        {list.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        <option value="__other">Other speaker id…</option>
      </select>
      {!known && <input className="input mt-2 font-mono text-xs" disabled={ro} value={value} placeholder="e.g. ritu_hi_social" onChange={(e) => onChange(e.target.value)} />}
    </>
  );
}

// ───────────────────────── Subscription & access ─────────────────────────

/** Organization owner/admin: the subscription, and which team members may use Pro Studio. */
export function ProAccess() {
  const { can } = useAuth();
  const status = useApi<any>("/api/pro/status");
  const q = useApi<any>(can("users:manage") ? "/api/pro/access" : null);
  const { busy, run } = useAction();
  const [allowed, setAllowed] = useState<string[] | null>(null);
  useEffect(() => { if (q.data && !allowed) setAllowed(q.data.members.filter((m: any) => m.allowed && !m.fixed).map((m: any) => m.id)); }, [q.data]);
  if (!can("users:manage")) return <ErrorBox error="Only the organization's owner or admin can manage Pro access." />;
  if (q.error || status.error) return <ErrorBox error={(q.error || status.error)!} />;
  if (!q.data || !status.data || !allowed) return <Loading />;
  const d = q.data;
  const save = () => run(async () => { await api.put("/api/pro/access", { userIds: allowed }); q.reload(); }, "Access saved");
  return (
    <div className="space-y-4">
      <PageHeader title="Subscription & access" subtitle="Pro is subscribed separately by each organization. The platform administrator switches it on; you decide who in your team can use it." />
      <Card title="Subscription">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <PlanBadge status={status.data} />
          {d.price != null && <span>₹{d.price} per month</span>}
          {d.proUntil && <span className="text-slate-600">Paid until {fmtIst(d.proUntil, { day: "2-digit", month: "short", year: "numeric" })}</span>}
          {!d.active && (d.requested ? <span className="text-emerald-700">Requested on {fmtIst(d.requested)}</span> : <Link className="btn-primary" to="/pro">Request Pro</Link>)}
        </div>
        <p className="mt-2 text-xs text-slate-500">AI usage is paid separately on your own fal.ai account, with the monthly limit you set in Pro providers & costs.</p>
      </Card>
      <Card title="Who can use Pro Studio" actions={<button className="btn-primary" disabled={busy} onClick={save} data-testid="pro-access-save"><Save className="size-4" /> Save</button>}>
        <table className="table">
          <thead><tr><th>Name</th><th>Role</th><th>Can use Pro Studio</th></tr></thead>
          <tbody>{d.members.map((m: any) => (
            <tr key={m.id}>
              <td><div className="font-medium">{m.name}</div><div className="text-xs text-slate-500">{m.email}</div></td>
              <td className="text-xs">{m.role.toLowerCase()}</td>
              <td>{m.fixed
                ? <span className="text-xs text-slate-500">{m.role === "OWNER" || m.role === "ADMIN" ? "Always (owner/admin)" : "Not possible for this role"}</span>
                : <Toggle checked={allowed.includes(m.id)} onChange={(v) => setAllowed(v ? [...allowed, m.id] : allowed.filter((x) => x !== m.id))} label={allowed.includes(m.id) ? "Allowed" : "Not allowed"} />}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">Allowed editors can create Pro jobs (which spend fal.ai credit). Publishing still needs the usual approval rights.</p>
      </Card>
    </div>
  );
}

const FORMAT_LABEL: Record<string, string> = { avatar_reel: "Avatar Reel", animated_reel: "Animated Reel", cinematic_reel: "Cinematic Reel", photo_carousel_reel: "Photo Reel", carousel: "Carousel", photo_post: "Photo post" };

/** Automatic Pro posts: how many a month, budget, gap, time, channels and formats; plus what is planned. */
function AutoPlanCard({ f, setF, ro }: { f: any; setF: (v: any) => void; ro: boolean }) {
  const q = useApi<any>("/api/pro/auto");
  useEffect(() => { const h = () => q.reload(); window.addEventListener("pmma:pro-auto", h); return () => window.removeEventListener("pmma:pro-auto", h); }, []);
  const ap = f.autoPlan;
  const set = (patch: any) => setF({ ...f, autoPlan: { ...ap, ...patch } });
  return (
    <Card title="Automatic Pro posts" actions={<span className="text-xs text-slate-500">Saved with the Save button above</span>}>
      <Toggle checked={ap.enabled} disabled={ro} onChange={(v) => set({ enabled: v })} label={<span>Plan Pro posts into the Content Calendar every month <span className="text-xs text-slate-500">(you approve each month's plan with its expected output first; approved posts are then made and posted automatically)</span></span>} />
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Posts per month"><input className="input" type="number" min={1} max={15} disabled={ro} value={ap.postsPerMonth} onChange={(e) => set({ postsPerMonth: Number(e.target.value) })} /></Field>
        <Field label="Monthly budget (USD)" hint="Posts that would go over it are not planned, or are skipped."><input className="input" inputMode="decimal" disabled={ro} value={ap.monthlyBudgetUsd} onChange={(e) => set({ monthlyBudgetUsd: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} /></Field>
        <Field label="Days between posts" hint="e.g. 3,4 alternates 3 and 4 days."><input className="input" disabled={ro} defaultValue={ap.gapDays.join(",")} onBlur={(e) => set({ gapDays: e.target.value.split(/[,\s]+/).map(Number).filter((n) => n >= 1 && n <= 14) })} /></Field>
        <Field label="Time (IST)"><input className="input" type="time" disabled={ro} value={ap.time} onChange={(e) => set({ time: e.target.value })} /></Field>
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-sm">
        {["FACEBOOK", "INSTAGRAM"].map((c) => <label key={c} className="flex items-center gap-1.5"><input type="checkbox" disabled={ro} checked={ap.channels.includes(c)} onChange={(e) => set({ channels: e.target.checked ? [...ap.channels, c] : ap.channels.filter((x: string) => x !== c) })} /> {c === "FACEBOOK" ? "Facebook" : "Instagram"}</label>)}
        <span className="text-slate-300">|</span>
        {Object.keys(FORMAT_LABEL).map((k) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" disabled={ro} checked={ap.formats.includes(k)} onChange={(e) => set({ formats: e.target.checked ? [...ap.formats, k] : ap.formats.filter((x: string) => x !== k) })} /> {FORMAT_LABEL[k]}</label>)}
      </div>
      {ap.formats.includes("avatar_reel") && !(f.presenterMediaId && f.presenterConsent) && <p className="mt-1 text-xs text-amber-700">Avatar Reels are left out until a presenter photo with consent is set.</p>}
      <div className="mt-4">
        <div className="mb-1 flex items-center text-sm font-medium">Planned and recent {q.data && <span className="ml-1 font-normal text-slate-500">· this month {q.data.month.count} post(s), about {fmtUsd(q.data.month.usd)}</span>}<Link className="btn-secondary ml-auto px-2 py-1 text-xs" to="/pro/plan">Open the monthly plan to approve</Link></div>
        {!q.data ? <Loading /> : !q.data.items.length ? <p className="text-sm text-slate-500">Nothing planned yet. Switch it on and save.</p> : (
          <table className="table"><thead><tr><th>When</th><th>Format</th><th>Idea</th><th>Status</th><th>Cost</th></tr></thead>
            <tbody>{q.data.items.map((r: any) => (
              <tr key={r.id}><td className="whitespace-nowrap text-xs">{fmtIst(r.post.scheduledAt)}</td><td className="text-xs">{FORMAT_LABEL[r.format]}</td><td className="text-sm">{r.idea}</td>
                <td><Badge className={(PLAN_STATUS[r.status] ?? ["", "bg-slate-100"])[1]}>{(PLAN_STATUS[r.status] ?? [r.status])[0]}</Badge></td><td className="text-xs">{fmtUsd(r.costUsd || r.estimateUsd)}</td></tr>
            ))}</tbody></table>
        )}
      </div>
    </Card>
  );
}

// ───────────────────────── Monthly plan ─────────────────────────

const PLAN_STATUS: Record<string, [string, string]> = {
  proposed: ["Waiting for your approval", "bg-amber-100 text-amber-900"], approved: ["Approved · made on its day", "bg-sky-100 text-sky-800"],
  running: ["Being made", "bg-violet-100 text-violet-800"], ready: ["Made", "bg-emerald-100 text-emerald-800"], failed: ["Failed", "bg-red-100 text-red-800"], cancelled: ["Removed / skipped", "bg-slate-100 text-slate-500"],
};

export function ProPlan() {
  return <Gate><PlanInner /></Gate>;
}

function PlanInner() {
  const [params, setParams] = useSearchParams();
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const month = params.get("month") ?? thisMonth;
  const q = useApi<any>(`/api/pro/plan?month=${month}`);
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [edit, setEdit] = useState<{ jobId: string; idea: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const shift = (d: number) => { const [y, m] = month.split("-").map(Number); const t = new Date(y, m - 1 + d, 1); setParams({ month: `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}` }); };
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data;
  const monthName = new Date(`${month}-01T12:00:00`).toLocaleString("en-IN", { month: "long", year: "numeric" });
  return (
    <div className="space-y-4">
      <PageHeader title={`Monthly Pro plan: ${monthName}`} subtitle="Check the expected output of each automatic Pro post. Nothing is generated or paid for until you approve; approved posts are made on their day and posted automatically (anything a check flags comes to the Approval Queue instead)."
        actions={<div className="flex gap-1"><button className="btn-secondary px-2" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft className="size-4" /></button><button className="btn-secondary px-2" aria-label="Next month" onClick={() => shift(1)}><ChevronRight className="size-4" /></button></div>} />
      <Card>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span><strong>{d.items.filter((i: any) => i.postStatus !== "CANCELLED").length}</strong> posts</span>
          <span>Estimated <strong>{fmtUsd(d.usd)}</strong> of the {fmtUsd(d.budgetUsd)} monthly budget</span>
          {d.proposed > 0 && <Badge className="bg-amber-100 text-amber-900">{d.proposed} waiting for approval</Badge>}
          <div className="ml-auto flex gap-2">
            {!d.items.length && d.enabled && can("settings:edit") && <button className="btn-secondary" disabled={busy} onClick={() => run(async () => { await api.post("/api/pro/plan/propose", { month }); q.reload(); }, "Plan proposed")}><Sparkles className="size-4" /> Propose a plan for this month</button>}
            {d.proposed > 0 && can("content:approve") && <button className="btn-primary" disabled={busy} data-testid="plan-approve" onClick={() => run(async () => { if (!window.confirm(`Approve ${d.proposed} Pro post(s), about ${fmtUsd(d.usd)}? They will be generated on their day and posted automatically.`)) return; await api.post("/api/pro/plan/approve", { month }); q.reload(); }, "Plan approved")}><Check className="size-4" /> Approve plan</button>}
          </div>
        </div>
        {!d.enabled && <p className="mt-2 text-sm text-slate-600">Automatic Pro posts are off. Switch them on in <Link className="underline" to="/pro/settings">Pro settings</Link>.</p>}
      </Card>
      {!d.items.length ? <Card><Empty>No Pro posts planned for {monthName}.</Empty></Card> : d.items.map((it: any) => {
        const [label, cls] = PLAN_STATUS[it.status] ?? [it.status, "bg-slate-100"];
        const e = it.expected;
        const changeable = ["proposed", "approved"].includes(it.status) && it.postStatus !== "CANCELLED";
        return (
          <Card key={it.jobId} title={<span className="flex flex-wrap items-center gap-2"><span className="text-sm text-slate-500">{fmtIst(it.at, { weekday: "short", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })}</span> {FORMAT_LABEL[it.format]} <Badge className={cls}>{label}</Badge></span>}
            actions={<span className="text-xs text-slate-500">{fmtUsd(it.costUsd || it.estimateUsd)}</span>}>
            <div className="space-y-2 text-sm">
              <div><span className="label">Idea</span>{it.idea}</div>
              {e && <>
                <div><span className="label">Hook</span><strong>{e.hook}</strong></div>
                <button className="text-xs underline" onClick={() => setOpen(open === it.jobId ? null : it.jobId)}>{open === it.jobId ? "Hide" : "Show"} scenes and captions</button>
                {open === it.jobId && (
                  <div className="space-y-3 rounded-lg bg-slate-50 p-3">
                    {e.style && <p className="text-xs"><strong>Look:</strong> {e.style}</p>}
                    <ol className="space-y-2">{e.scenes.map((sc: any, k: number) => (
                      <li key={k} className="rounded-md bg-white p-2 text-xs">
                        <div className="font-semibold">{it.format.endsWith("_reel") ? `Scene ${k + 1}${sc.seconds ? ` · ${sc.seconds}s` : ""}` : `Slide ${k + 1}`}{sc.headline ? `: “${sc.headline}”` : ""}</div>
                        {sc.subtext && <div className="text-slate-600">{sc.subtext}</div>}
                        <div className="text-slate-600"><strong>Picture:</strong> {sc.picture}</div>
                        {(sc.camera || sc.lighting || sc.motion) && <div className="text-slate-500">{[sc.camera, sc.lighting, sc.motion].filter(Boolean).join(" · ")}</div>}
                        {sc.narration && <div><strong>Voice:</strong> “{sc.narration}”</div>}
                      </li>
                    ))}</ol>
                    <div className="grid gap-2 md:grid-cols-2">
                      <div><span className="label">Instagram caption</span><p className="whitespace-pre-line text-xs">{e.instagramCaption}</p><p className="mt-1 text-xs text-sky-700">{e.hashtags.map((h: string) => `#${h.replace(/^#/, "")}`).join(" ")}</p></div>
                      <div><span className="label">Facebook caption</span><p className="whitespace-pre-line text-xs">{e.facebookCaption}</p></div>
                    </div>
                    {e.firstComment && <p className="text-xs"><strong>First comment:</strong> {e.firstComment}</p>}
                  </div>
                )}
              </>}
              {it.error && <p className="text-xs text-red-700">{it.error}</p>}
              {changeable && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {it.status === "proposed" && can("content:approve") && <button className="btn-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => run(async () => { await api.post("/api/pro/plan/approve", { month, jobIds: [it.jobId] }); q.reload(); }, "Approved")}><Check className="size-3.5" /> Approve this one</button>}
                  {can("content:edit") && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEdit({ jobId: it.jobId, idea: it.idea })}><RotateCcw className="size-3.5" /> Change idea</button>}
                  {can("content:edit") && <button className="btn-ghost px-2 py-1 text-xs text-red-700" disabled={busy} onClick={() => run(async () => { if (!window.confirm("Remove this post from the plan?")) return; await api.del(`/api/pro/plan/items/${it.jobId}`); q.reload(); }, "Removed")}><XCircle className="size-3.5" /> Remove</button>}
                  {it.postStatus !== "DRAFT" && <Link className="btn-ghost px-2 py-1 text-xs" to={`/pro?job=${it.jobId}`}>Open</Link>}
                </div>
              )}
              {!changeable && it.status !== "cancelled" && <Link className="text-xs underline" to={`/pro?job=${it.jobId}`}>Open the result</Link>}
            </div>
          </Card>
        );
      })}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Change the idea"
        footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy || !edit || edit.idea.trim().length < 5} onClick={() => run(async () => { await api.post(`/api/pro/plan/items/${edit!.jobId}/redo`, { idea: edit!.idea }); setEdit(null); q.reload(); }, "New expected output written; approve it again")}>Rewrite</button></>}>
        {edit && <Field label="Idea" hint="The scenes and captions are rewritten (free text AI only). The item then needs approval again."><textarea className="input min-h-24" value={edit.idea} onChange={(e) => setEdit({ ...edit, idea: e.target.value })} /></Field>}
      </Modal>
    </div>
  );
}
