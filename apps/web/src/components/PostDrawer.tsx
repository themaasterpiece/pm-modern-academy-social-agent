import { useEffect, useState } from "react";
import { CheckCircle2, XCircle, RefreshCw, Send, Clock, Wand2, History, AlertTriangle, ShieldCheck, ExternalLink, Ban, RotateCcw } from "lucide-react";
import { api } from "../lib/api";
import { toast, useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst, toIstInput, fromIstInput } from "../lib/format";
import { CATEGORIES, CATEGORY_LABEL, FORMAT_LABEL, LANG_LABEL, PLATFORM_LABEL } from "../lib/labels";
import { Modal, StatusBadge, CategoryBadge, Badge, Loading, ErrorBox, Field, Tabs } from "./ui";
import { PostPreviews } from "./PostPreview";

const EDITABLE = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED", "REJECTED", "PARTIALLY_PUBLISHED"];

export function PostDrawer({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged?: () => void }) {
  const { data: post, error, reload, setData } = useApi<any>(id ? `/api/posts/${id}` : null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [tab, setTab] = useState<"preview" | "edit" | "history" | "publishing">("preview");
  const [form, setForm] = useState<any>({});
  const [when, setWhen] = useState("");
  const [reason, setReason] = useState("");
  const [brief, setBrief] = useState("");

  useEffect(() => {
    if (!post) return;
    setForm({ title: post.title, captionFacebook: post.captionFacebook ?? "", captionInstagram: post.captionInstagram ?? "", hashtags: post.hashtags.join(" "), overlayHeadline: post.overlayHeadline ?? "", overlaySubtext: post.overlaySubtext ?? "", cta: post.cta ?? "", category: post.category, language: post.language, platforms: post.platforms });
    setWhen(toIstInput(post.scheduledAt));
  }, [post?.id, post?.version]);
  useEffect(() => { setTab("preview"); }, [id]);
  // Poll while the AI is working.
  useEffect(() => {
    if (post?.status !== "GENERATING") return;
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [post?.status]);

  const done = (p: any, msg?: string) => { if (p?.id && Array.isArray(p.platforms)) setData(p); onChanged?.(); return msg; };
  const act = (fn: () => Promise<any>, msg: string) => run(async () => done(await fn()), msg);
  const safety = post?.safetyNotes as { status: string; issues: { rule: string; severity: string; message: string; excerpt?: string }[] } | null;
  const editable = post && EDITABLE.includes(post.status) && can("content:edit");

  return (
    <Modal open={!!id} onClose={onClose} wide title={post ? <span className="flex items-center gap-2">{post.title} <StatusBadge status={post.status} /></span> : "Post"}>
      {error && <ErrorBox error={error} />}
      {!post && !error && <Loading />}
      {post && (
        <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <CategoryBadge category={post.category} />
              <Badge className="bg-slate-100">{FORMAT_LABEL[post.format]}</Badge>
              <Badge className="bg-slate-100">{LANG_LABEL[post.language] ?? post.language}</Badge>
              {post.platforms.map((p: string) => <Badge key={p} className="bg-slate-100">{PLATFORM_LABEL[p]}</Badge>)}
              <span className="text-slate-500"><Clock className="mr-1 inline size-3.5" />{fmtIst(post.scheduledAt)} IST</span>
              {post.autonomous && <Badge className="bg-violet-100 text-violet-800">Autonomous</Badge>}
            </div>
            {safety && safety.issues?.length > 0 && (
              <div className={`mb-3 rounded-lg border p-3 text-sm ${safety.status === "blocked" ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                <div className="mb-1 flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" /> Safety check: {safety.status}</div>
                <ul className="list-disc space-y-0.5 pl-5">{safety.issues.map((i, k) => <li key={k}>{i.message}{i.excerpt && <span className="text-xs opacity-75"> (“{i.excerpt}”)</span>}</li>)}</ul>
                {can("content:edit") && EDITABLE.includes(post.status) && <button className="btn-ghost mt-2 px-2 py-1 text-xs" disabled={busy} data-testid="recheck-safety" onClick={() => act(() => api.post(`/api/posts/${post.id}/safety-check`), "Safety re-checked")}><ShieldCheck className="size-3.5" /> Re-check</button>}
              </div>
            )}
            {post.safetyStatus === "passed" && <div className="mb-3 flex items-center gap-1.5 text-sm text-emerald-700"><ShieldCheck className="size-4" /> Passed the safety policy</div>}
            {post.status === "GENERATING" && <div className="mb-3 rounded-lg bg-violet-50 p-3 text-sm text-violet-900">The AI is writing the caption and building the creative. This usually takes under a minute.</div>}
            {post.rejectionReason && post.status === "REJECTED" && <div className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-900">Rejected: {post.rejectionReason}</div>}

            <Tabs value={tab} onChange={setTab} tabs={[{ key: "preview", label: "Preview" }, { key: "edit", label: "Edit" }, { key: "history", label: `Versions (${post.versions.length})` }, { key: "publishing", label: "Publishing" }]} />

            {tab === "preview" && <PostPreviews post={post} platforms={post.platforms} />}

            {tab === "edit" && (
              <div className="space-y-3">
                {!editable && <p className="muted">This post can no longer be edited.</p>}
                <fieldset disabled={!editable} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Title"><input className="input" value={form.title ?? ""} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
                    <Field label="Category"><select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></Field>
                    <Field label="Language"><select className="input" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>{Object.entries(LANG_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                  </div>
                  <Field label="Instagram caption"><textarea className="input min-h-32" value={form.captionInstagram} onChange={(e) => setForm({ ...form, captionInstagram: e.target.value })} /></Field>
                  <Field label="Facebook caption"><textarea className="input min-h-32" value={form.captionFacebook} onChange={(e) => setForm({ ...form, captionFacebook: e.target.value })} /></Field>
                  <Field label="Hashtags (space separated)" hint="Facebook uses the first 3, Instagram up to 8 (see Settings)."><input className="input" value={form.hashtags} onChange={(e) => setForm({ ...form, hashtags: e.target.value })} /></Field>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="On-image headline"><input className="input" value={form.overlayHeadline} onChange={(e) => setForm({ ...form, overlayHeadline: e.target.value })} /></Field>
                    <Field label="On-image subtext"><input className="input" value={form.overlaySubtext} onChange={(e) => setForm({ ...form, overlaySubtext: e.target.value })} /></Field>
                    <Field label="CTA"><input className="input" value={form.cta} onChange={(e) => setForm({ ...form, cta: e.target.value })} /></Field>
                  </div>
                  <div className="flex gap-4 text-sm">
                    {["FACEBOOK", "INSTAGRAM"].map((p) => (
                      <label key={p} className="flex items-center gap-1.5"><input type="checkbox" checked={form.platforms?.includes(p)} onChange={(e) => setForm({ ...form, platforms: e.target.checked ? [...form.platforms, p] : form.platforms.filter((x: string) => x !== p) })} /> {PLATFORM_LABEL[p]}</label>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-primary" disabled={busy} onClick={() => act(() => api.patch(`/api/posts/${post.id}`, { ...form, hashtags: form.hashtags.split(/[\s,]+/).filter(Boolean), cta: form.cta || null }), "Saved. Safety re-checked.")}>Save changes</button>
                    <button className="btn-secondary" disabled={busy} onClick={() => act(() => api.post(`/api/posts/${post.id}/render`), "Creative re-rendered")}><Wand2 className="size-4" /> Re-render creative with this text</button>
                  </div>
                </fieldset>
              </div>
            )}

            {tab === "history" && (
              <table className="table">
                <thead><tr><th>Version</th><th>Change</th><th>By</th><th>When (IST)</th><th /></tr></thead>
                <tbody>{post.versions.map((v: any) => (
                  <tr key={v.id}><td>v{v.version}</td><td>{v.reason ?? v.source}</td><td>{v.changedBy ? "user" : v.source}</td><td>{fmtIst(v.createdAt)}</td>
                    <td>{editable && v.version !== post.version && <button className="btn-ghost text-xs" onClick={() => act(() => api.post(`/api/posts/${post.id}/versions/${v.version}/restore`), `Restored v${v.version}`)}><History className="size-3.5" /> Restore</button>}</td></tr>
                ))}</tbody>
              </table>
            )}

            {tab === "publishing" && (
              <div className="space-y-3">
                {!post.publishingJobs.length && <p className="muted">Not scheduled on any platform yet.</p>}
                {post.publishingJobs.map((j: any) => (
                  <div key={j.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2"><strong>{PLATFORM_LABEL[j.platform]}</strong> <StatusBadge status={j.status} /> <span className="text-slate-500">attempts {j.attempts}/{j.maxAttempts}</span>
                      {j.permalink && <a className="ml-auto inline-flex items-center gap-1 text-navy-700 underline" href={j.permalink} target="_blank" rel="noreferrer">View post <ExternalLink className="size-3" /></a>}</div>
                    {j.lastError && <p className="mt-1 text-red-700">{j.lastError}</p>}
                    {can("content:publish") && ["FAILED", "MISSED", "CANCELLED", "HELD"].includes(j.status) && !j.externalId && <button className="btn-secondary mt-2" data-testid={`retry-${j.platform}`} disabled={busy} onClick={() => run(async () => { await api.post(`/api/publishing/jobs/${j.id}/retry`); done(await api.get(`/api/posts/${post.id}`)); }, `Retrying on ${PLATFORM_LABEL[j.platform]}`)}><RotateCcw className="size-4" /> Retry on {PLATFORM_LABEL[j.platform]}</button>}
                    {j.attemptsLog.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-slate-600">{j.attemptsLog.map((a: any) => <li key={a.id}>#{a.attemptNo} · {fmtIst(a.startedAt)} · {a.outcome}{a.message ? ` · ${a.message}` : ""}</li>)}</ul>}
                  </div>
                ))}
              </div>
            )}
          </div>

          <aside className="space-y-3">
            {can("content:approve") && ["PENDING_APPROVAL", "DRAFT", "REJECTED", "APPROVED"].includes(post.status) && post.status !== "APPROVED" && (
              <div className="card space-y-2 p-3">
                <div className="label">Approval</div>
                <Field label="Publish at (IST)"><input type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
                <button className="btn w-full bg-emerald-600 text-white hover:bg-emerald-700" disabled={busy || post.safetyStatus === "blocked"} data-testid="approve"
                  onClick={() => act(() => api.post(`/api/posts/${post.id}/approve`, { scheduledAt: when ? fromIstInput(when) : undefined, overrideFlags: post.safetyStatus === "flagged" }), "Approved and scheduled")}>
                  <CheckCircle2 className="size-4" /> {post.safetyStatus === "flagged" ? "Approve despite flags" : "Approve & schedule"}
                </button>
                <input className="input" placeholder="Reason for rejection" value={reason} onChange={(e) => setReason(e.target.value)} />
                <button className="btn-secondary w-full" disabled={busy} onClick={() => act(() => api.post(`/api/posts/${post.id}/reject`, { reason }), "Rejected")}><XCircle className="size-4" /> Reject</button>
              </div>
            )}
            {can("content:edit") && EDITABLE.includes(post.status) && (
              <div className="card space-y-2 p-3">
                <div className="label">Schedule</div>
                <input type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} />
                <button className="btn-secondary w-full" disabled={busy || !when} onClick={() => act(() => api.post(`/api/posts/${post.id}/reschedule`, { scheduledAt: fromIstInput(when) }), "Rescheduled")}><Clock className="size-4" /> Reschedule</button>
                {can("content:publish") && post.safetyStatus !== "blocked" && <button className="btn-secondary w-full" disabled={busy} onClick={() => run(async () => { const r: any = await api.post(`/api/posts/${post.id}/publish-now`); done(r); toast(r?.notice ?? "Publishing now", r?.notice ? "info" : "success"); })}><Send className="size-4" /> Publish now</button>}
              </div>
            )}
            {can("content:edit") && EDITABLE.includes(post.status) && (
              <div className="card space-y-2 p-3">
                <div className="label">Regenerate with AI</div>
                <textarea className="input min-h-16" placeholder="Optional direction, e.g. warmer tone, mention the library" value={brief} onChange={(e) => setBrief(e.target.value)} />
                <button className="btn-secondary w-full" disabled={busy} onClick={() => act(() => api.post(`/api/posts/${post.id}/regenerate`, { brief: brief || undefined }), "Regenerating…")}><RefreshCw className="size-4" /> Regenerate</button>
                <button className="btn-ghost w-full text-red-700" disabled={busy} onClick={() => act(() => api.post(`/api/posts/${post.id}/cancel`), "Post cancelled")}><Ban className="size-4" /> Cancel post</button>
              </div>
            )}
            {post.aiMeta && <div className="text-xs text-slate-500">Written by {post.aiMeta.textProvider ?? post.aiMeta.provider ?? "AI"} {post.aiMeta.model ? `(${post.aiMeta.model})` : ""}{post.aiMeta.costUsd ? ` · $${Number(post.aiMeta.costUsd).toFixed(4)}` : ""}</div>}
          </aside>
        </div>
      )}
    </Modal>
  );
}
