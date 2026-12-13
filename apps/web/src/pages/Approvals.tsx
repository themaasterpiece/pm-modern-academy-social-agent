import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst } from "../lib/format";
import { FORMAT_LABEL } from "../lib/labels";
import { PageHeader, Loading, Empty, StatusBadge, CategoryBadge, Badge } from "../components/ui";
import { PostDrawer } from "../components/PostDrawer";

export function Approvals() {
  const q = useApi<any>("/api/posts?status=PENDING_APPROVAL&take=100", { refreshMs: 30_000 });
  const [open, setOpen] = useState<string | null>(null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  const items = q.data?.items ?? [];
  const safe = items.filter((p: any) => p.safetyStatus === "passed" && p.scheduledAt && new Date(p.scheduledAt) > new Date());
  return (
    <div>
      <PageHeader title="Approval Queue" subtitle="Posts the AI has prepared. Approve, edit, reschedule, regenerate or reject."
        actions={can("content:approve") && safe.length > 1 && <button className="btn-primary" disabled={busy} onClick={() => run(async () => { for (const p of safe) await api.post(`/api/posts/${p.id}/approve`, {}); q.reload(); }, `${safe.length} posts approved`)}><CheckCircle2 className="size-4" /> Approve all {safe.length} that passed safety</button>} />
      {q.loading && !q.data ? <Loading /> : !items.length ? <Empty>Nothing waiting for approval.</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {items.map((p: any) => {
            const m = p.media.find((x: any) => x.role === "cover") ?? p.media.find((x: any) => x.role === "final");
            return (
              <button key={p.id} onClick={() => setOpen(p.id)} className="card overflow-hidden text-left transition hover:shadow-md" data-testid="approval-card">
                <div className="aspect-[4/5] bg-slate-100">{m && (m.media.mimeType.startsWith("video") ? <video src={m.media.url} className="size-full object-cover" muted /> : <img src={m.media.url} alt="" className="size-full object-cover" />)}</div>
                <div className="space-y-1.5 p-3">
                  <div className="flex flex-wrap items-center gap-1.5"><CategoryBadge category={p.category} /><Badge className="bg-slate-100">{FORMAT_LABEL[p.format]}</Badge>
                    {p.safetyStatus !== "passed" && <Badge className={p.safetyStatus === "blocked" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}>{p.safetyStatus}</Badge>}</div>
                  <div className="line-clamp-2 text-sm font-medium">{p.hook ?? p.title}</div>
                  <div className="text-xs text-slate-500">{fmtIst(p.scheduledAt)} IST</div>
                </div>
              </button>
            );
          })}
        </div>
      )}
      <PostDrawer id={open} onClose={() => setOpen(null)} onChanged={q.reload} />
    </div>
  );
}
