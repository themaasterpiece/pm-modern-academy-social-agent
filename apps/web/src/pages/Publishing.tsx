import { useState } from "react";
import { RotateCcw, Ban } from "lucide-react";
import { api, qs } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst } from "../lib/format";
import { FORMAT_LABEL, PLATFORM_LABEL, humanize } from "../lib/labels";
import { PageHeader, Card, Loading, Empty, StatusBadge, Tabs, Modal } from "../components/ui";
import { PostDrawer } from "../components/PostDrawer";

export function Publishing() {
  const [tab, setTab] = useState<"jobs" | "failed" | "audit">("jobs");
  const { can } = useAuth();
  const st = useApi<any>("/api/publishing/status", { refreshMs: 15_000 });
  return (
    <div>
      <PageHeader title="Publishing Logs" subtitle="Every publishing job and attempt, the failed queue, and the audit trail of who changed what." />
      {st.data && <div className="mb-4 flex flex-wrap gap-2 text-sm">{Object.entries(st.data.counts).filter(([, n]) => (n as number) > 0).map(([k, n]) => <span key={k} className="flex items-center gap-1.5"><StatusBadge status={k} /> {n as number}</span>)}</div>}
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "jobs", label: "All jobs" }, { key: "failed", label: `Failed queue${st.data ? ` (${(st.data.counts.FAILED ?? 0) + (st.data.counts.MISSED ?? 0)})` : ""}` }, ...(can("audit:view") ? [{ key: "audit" as const, label: "Audit log" }] : [])]} />
      {tab === "jobs" && <Jobs />}
      {tab === "failed" && <Failed onChange={st.reload} />}
      {tab === "audit" && <Audit />}
    </div>
  );
}

function Jobs() {
  const [status, setStatus] = useState("");
  const [platform, setPlatform] = useState("");
  const [page, setPage] = useState(0);
  const q = useApi<any>(`/api/publishing/jobs${qs({ status, platform, limit: 50, offset: page * 50 })}`, { refreshMs: 20_000 });
  const [job, setJob] = useState<string | null>(null);
  const [post, setPost] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <select className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Status"><option value="">All statuses</option>{["SCHEDULED", "QUEUED", "RUNNING", "RETRY_WAIT", "SUCCEEDED", "FAILED", "MISSED", "HELD", "CANCELLED"].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</select>
        <select className="input w-auto" value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Platform"><option value="">Both platforms</option><option value="FACEBOOK">Facebook</option><option value="INSTAGRAM">Instagram</option></select>
      </div>
      <Card pad={false}>{!q.data ? <Loading /> : !q.data.items.length ? <div className="p-4"><Empty>No publishing jobs yet.</Empty></div> : (
        <div className="overflow-x-auto"><table className="table" data-testid="jobs-table"><thead><tr><th>Scheduled (IST)</th><th>Post</th><th>Platform</th><th>Format</th><th>Status</th><th>Attempts</th><th>Detail</th></tr></thead>
          <tbody>{q.data.items.map((j: any) => (
            <tr key={j.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setJob(j.id)}>
              <td className="whitespace-nowrap">{fmtIst(j.scheduledAt)}</td><td className="max-w-56 truncate"><button className="underline decoration-dotted" onClick={(e) => { e.stopPropagation(); setPost(j.post.id); }}>{j.post.title}</button></td>
              <td>{PLATFORM_LABEL[j.platform]}</td><td>{FORMAT_LABEL[j.format]}</td><td><StatusBadge status={j.status} /></td><td className="tabular-nums">{j.attempts}/{j.maxAttempts}</td>
              <td className="max-w-72 truncate text-xs">{j.permalink ? <a href={j.permalink} target="_blank" rel="noreferrer" className="text-navy-700 underline" onClick={(e) => e.stopPropagation()}>{j.externalId}</a> : <span className="text-red-700">{j.lastError}</span>}</td>
            </tr>
          ))}</tbody></table></div>
      )}</Card>
      {q.data && q.data.total > 50 && <div className="flex items-center gap-2 text-sm"><button className="btn-secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page + 1} of {Math.ceil(q.data.total / 50)}</span><button className="btn-secondary" disabled={(page + 1) * 50 >= q.data.total} onClick={() => setPage(page + 1)}>Next</button></div>}
      <JobModal id={job} onClose={() => setJob(null)} />
      <PostDrawer id={post} onClose={() => setPost(null)} onChanged={q.reload} />
    </div>
  );
}

function JobModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useApi<any>(id ? `/api/publishing/jobs/${id}` : null);
  const j = q.data;
  return (
    <Modal open={!!id} onClose={onClose} wide title={j ? `${PLATFORM_LABEL[j.platform]} ${FORMAT_LABEL[j.format]}: ${j.post.title}` : "Job"}>
      {!j ? <Loading /> : (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-4"><StatusBadge status={j.status} /><span>Scheduled {fmtIst(j.scheduledAt)}</span><span>Next run {fmtIst(j.runAt)}</span>{j.publishedAt && <span>Published {fmtIst(j.publishedAt)}</span>}<span className="font-mono text-xs">key {j.idempotencyKey}</span></div>
          {j.lastError && <p className="rounded bg-red-50 p-2 text-red-800">{j.lastError}</p>}
          <table className="table"><thead><tr><th>#</th><th>Started</th><th>Outcome</th><th>HTTP</th><th>Error code</th><th>Message</th><th>ms</th></tr></thead>
            <tbody>{j.attemptsLog.map((a: any) => <tr key={a.id}><td>{a.attemptNo}</td><td className="whitespace-nowrap">{fmtIst(a.startedAt)}</td><td>{a.outcome}</td><td>{a.httpStatus ?? "—"}</td><td>{a.errorCode ?? "—"}</td><td className="max-w-80 break-words text-xs">{a.message}</td><td>{a.durationMs}</td></tr>)}
              {!j.attemptsLog.length && <tr><td colSpan={7} className="text-slate-500">No attempts yet.</td></tr>}</tbody></table>
        </div>
      )}
    </Modal>
  );
}

function Failed({ onChange }: { onChange: () => void }) {
  const q = useApi<any[]>("/api/publishing/failed");
  const { can } = useAuth();
  const { busy, run } = useAction();
  return (
    <Card pad={false}>{!q.data ? <Loading /> : !q.data.length ? <div className="p-4"><Empty>No failed or missed posts. 🎉</Empty></div> : (
      <table className="table" data-testid="failed-table"><thead><tr><th>Post</th><th>Platform</th><th>Status</th><th>Why</th><th>When (IST)</th><th /></tr></thead>
        <tbody>{q.data.map((j) => (
          <tr key={j.id}><td className="font-medium">{j.post.title}</td><td>{PLATFORM_LABEL[j.platform]}</td><td><StatusBadge status={j.status} /></td><td className="max-w-80 text-xs text-red-800">{j.lastError}</td><td className="whitespace-nowrap">{fmtIst(j.updatedAt)}</td>
            <td className="whitespace-nowrap">{can("content:publish") && !j.externalId && <><button className="btn-secondary text-xs" disabled={busy} onClick={() => run(async () => { await api.post(`/api/publishing/jobs/${j.id}/retry`); q.reload(); onChange(); }, "Queued for retry")}><RotateCcw className="size-3.5" /> Retry</button>
              <button className="btn-ghost text-xs" disabled={busy} onClick={() => run(async () => { await api.post(`/api/publishing/jobs/${j.id}/cancel`); q.reload(); onChange(); }, "Removed from the queue")}><Ban className="size-3.5" /> Dismiss</button></>}</td></tr>
        ))}</tbody></table>
    )}</Card>
  );
}

function Audit() {
  const [action, setAction] = useState("");
  const q = useApi<any[]>(`/api/publishing/audit${qs({ action, limit: 200 })}`);
  return (
    <div className="space-y-3">
      <input className="input max-w-xs" placeholder="Filter by action, e.g. post. or publishing." value={action} onChange={(e) => setAction(e.target.value)} />
      <Card pad={false}>{!q.data ? <Loading /> : (
        <div className="overflow-x-auto"><table className="table"><thead><tr><th>When (IST)</th><th>Who</th><th>Action</th><th>Item</th><th>Details</th></tr></thead>
          <tbody>{q.data.map((a) => <tr key={a.id}><td className="whitespace-nowrap">{fmtIst(a.createdAt)}</td><td>{a.user?.name ?? a.actor}</td><td className="font-mono text-xs">{a.action}</td><td className="text-xs">{a.entityType ? `${a.entityType} ${a.entityId?.slice(-6) ?? ""}` : "—"}</td><td className="max-w-96 truncate font-mono text-[11px] text-slate-500" title={JSON.stringify(a.details)}>{a.details ? JSON.stringify(a.details) : ""}</td></tr>)}</tbody></table></div>
      )}</Card>
    </div>
  );
}
