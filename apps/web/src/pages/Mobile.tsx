import { useOrgName } from "../components/OrgMark";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, CheckCircle2, LogOut, RefreshCw, Send, ShieldAlert, XCircle } from "lucide-react";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { toast, useApi } from "../lib/hooks";
import { fmtIst } from "../lib/format";
import { CATEGORY_LABEL, FORMAT_LABEL, PLATFORM_LABEL } from "../lib/labels";
import { Spinner } from "../components/ui";

/**
 * Phone approval screen (/m). Installable as an app ("Add to Home Screen"); with alerts on, every post that
 * is ready for approval sends a notification that opens this screen at that post. One tap approves.
 */

type PushState = "checking" | "unsupported" | "ios-install" | "off" | "denied" | "on";

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

function b64ToUint8(b64: string): Uint8Array {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? "Android" : isIos() ? "iPhone" : /windows/i.test(ua) ? "Windows" : /mac/i.test(ua) ? "Mac" : "Phone";
  const br = /edg\//i.test(ua) ? "Edge" : /samsungbrowser/i.test(ua) ? "Samsung Internet" : /chrome|crios/i.test(ua) ? "Chrome" : /firefox|fxios/i.test(ua) ? "Firefox" : /safari/i.test(ua) ? "Safari" : "browser";
  return `${os} ${br}`;
}

function usePush() {
  const [state, setState] = useState<PushState>("checking");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState(isIos() && !isStandalone() ? "ios-install" : "unsupported");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      if (sub) { setEndpoint(sub.endpoint); setState("on"); }
      else setState(Notification.permission === "denied" ? "denied" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  const enable = async () => {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { setState(perm === "denied" ? "denied" : "off"); return; }
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api.get<{ publicKey: string }>("/api/push/key");
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(publicKey) as BufferSource });
    const json = sub.toJSON();
    await api.post("/api/push/subscribe", { subscription: { endpoint: json.endpoint, keys: json.keys }, label: deviceLabel() });
    setEndpoint(sub.endpoint);
    setState("on");
    toast("Alerts are on for this phone", "success");
  };
  const disable = async () => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { await api.post("/api/push/unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); }
    setEndpoint(null);
    setState("off");
  };
  const test = async () => { if (endpoint) { await api.post("/api/push/test", { endpoint }); toast("Test alert sent. It should arrive in a few seconds.", "info"); } };
  return { state, enable, disable, test };
}

function AlertsCard() {
  const p = usePush();
  const [busy, setBusy] = useState(false);
  const go = (fn: () => Promise<void>) => async () => { setBusy(true); try { await fn(); } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); } };
  if (p.state === "checking") return null;
  if (p.state === "on") return (
    <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
      <Bell className="size-4 shrink-0" /><span className="flex-1">Alerts are on for this phone.</span>
      <button className="font-medium underline" disabled={busy} onClick={go(p.test)}>Test</button>
      <button className="text-emerald-700" disabled={busy} onClick={go(p.disable)} aria-label="Turn alerts off"><BellOff className="size-4" /></button>
    </div>
  );
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" data-testid="alerts-setup">
      <p className="font-semibold">Get an alert when a post is ready</p>
      {p.state === "ios-install" && <p className="mt-1">On iPhone: tap <b>Share</b> → <b>Add to Home Screen</b>, open the app from the new icon, then come back here and tap “Turn on alerts”.</p>}
      {p.state === "unsupported" && <p className="mt-1">This browser can’t show alerts. Open this page in Chrome on Android, or add it to the Home Screen on iPhone.</p>}
      {p.state === "denied" && <p className="mt-1">Alerts are blocked for this site. Allow notifications for social.modernacademygaya.co.in in the browser’s site settings, then reload.</p>}
      {p.state === "off" && (
        <>
          <p className="mt-1">Tip: first add this page to your Home Screen (browser menu → <b>Add to Home screen</b> / <b>Install app</b>).</p>
          <button className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-navy-700 px-4 py-2.5 font-semibold text-white" disabled={busy} onClick={go(p.enable)}>
            {busy ? <Spinner /> : <Bell className="size-4" />} Turn on alerts
          </button>
        </>
      )}
    </div>
  );
}

function Swipe({ post }: { post: any }) {
  const finals = (post.media ?? []).filter((m: any) => m.role === "final").sort((a: any, b: any) => a.position - b.position);
  const cover = (post.media ?? []).find((m: any) => m.role === "cover");
  const [i, setI] = useState(0);
  if (!finals.length) return <div className="flex aspect-[4/5] items-center justify-center bg-slate-100 text-sm text-slate-500">No picture yet</div>;
  const tall = post.format === "REEL" || post.format === "STORY";
  return (
    <div className="relative bg-black">
      <div className={`flex snap-x snap-mandatory overflow-x-auto ${tall ? "max-h-[75vh]" : ""}`} onScroll={(e) => setI(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {finals.map((m: any) => (
          <div key={m.media.id ?? m.media.url} className="w-full shrink-0 snap-center">
            {m.media.mimeType.startsWith("video/")
              ? <video src={m.media.url} poster={cover?.media.url} controls playsInline preload="metadata" className={`mx-auto w-full ${tall ? "max-h-[75vh] object-contain" : ""}`} />
              : <img src={m.media.url} alt="" loading="lazy" className={`mx-auto w-full ${tall ? "max-h-[75vh] object-contain" : ""}`} />}
          </div>
        ))}
      </div>
      {finals.length > 1 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1.5">
          {finals.map((_: unknown, k: number) => <span key={k} className={`size-1.5 rounded-full ${k === i ? "bg-white" : "bg-white/40"}`} />)}
        </div>
      )}
    </div>
  );
}

function PostCard({ post, highlight, onDone }: { post: any; highlight: boolean; onDone: (id: string, msg: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<"INSTAGRAM" | "FACEBOOK">(post.platforms?.includes("INSTAGRAM") ? "INSTAGRAM" : "FACEBOOK");
  const [more, setMore] = useState(false);
  const [mode, setMode] = useState<null | "reject" | "regenerate">(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (highlight) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [highlight]);

  const issues: { message: string }[] = post.safetyNotes?.issues ?? [];
  const flagged = post.safetyStatus === "flagged", blocked = post.safetyStatus === "blocked";
  const caption = (tab === "INSTAGRAM" ? post.captionInstagram : post.captionFacebook) ?? "";
  const tags = (post.hashtags ?? []).map((h: string) => (h.startsWith("#") ? h : `#${h}`)).join(" ");

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true); setErr(null);
    try { await fn(); onDone(post.id, msg); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const approve = () => act(() => api.post(`/api/posts/${post.id}/approve`, { overrideFlags: flagged }), "Approved. It will go out at the scheduled time.");

  if (post.status === "GENERATING") return (
    <div className="flex items-center gap-3 rounded-2xl bg-white p-4 text-sm text-slate-600 shadow-sm"><Spinner /> <span><b>{post.title}</b> is being made…</span></div>
  );

  return (
    <div ref={ref} className={`overflow-hidden rounded-2xl bg-white shadow-sm ${highlight ? "ring-2 ring-navy-500" : ""}`} data-testid="m-post">
      <div className="px-4 pt-3 pb-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <span>{FORMAT_LABEL[post.format]}</span><span>·</span><span>{CATEGORY_LABEL[post.category]}</span>
          {post.admissionCampaignId && <span className="rounded bg-red-50 px-1.5 text-red-800 normal-case">🎓 Admission campaign</span>}
        </div>
        <h2 className="mt-0.5 text-base font-semibold text-slate-900">{post.title}</h2>
        <p className="text-sm text-slate-600">{post.status === "PENDING_APPROVAL" ? "Approve before " : "Goes out "}{fmtIst(post.scheduledAt, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} on {(post.platforms ?? []).map((p: string) => PLATFORM_LABEL[p]).join(" & ")}</p>
      </div>
      <Swipe post={post} />
      <div className="px-4 py-3">
        {post.platforms?.length > 1 && (
          <div className="mb-2 inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
            {(["INSTAGRAM", "FACEBOOK"] as const).map((p) => <button key={p} className={`rounded-md px-3 py-1 ${tab === p ? "bg-white shadow" : "text-slate-500"}`} onClick={() => setTab(p)}>{PLATFORM_LABEL[p]}</button>)}
          </div>
        )}
        <p className={`whitespace-pre-line text-sm text-slate-800 ${more ? "" : "line-clamp-6"}`}>{caption}{tags ? `\n\n${tags}` : ""}</p>
        {caption.length > 280 && <button className="mt-1 text-sm font-medium text-navy-700" onClick={() => setMore(!more)}>{more ? "Show less" : "Show full caption"}</button>}
        {(flagged || blocked) && (
          <div className={`mt-3 rounded-lg p-2.5 text-sm ${blocked ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-950"}`}>
            <p className="flex items-center gap-1.5 font-semibold"><ShieldAlert className="size-4" /> {blocked ? "Blocked by the safety check" : "Please check before approving"}</p>
            <ul className="mt-1 list-disc pl-5">{issues.map((x, k) => <li key={k}>{x.message}</li>)}</ul>
            {blocked && <p className="mt-1">Regenerate it, or edit it on the computer dashboard.</p>}
          </div>
        )}
        {err && <p className="mt-3 rounded-lg bg-red-50 p-2.5 text-sm text-red-900">{err}</p>}
        {mode && (
          <div className="mt-3">
            <textarea className="w-full rounded-lg border border-slate-300 p-2 text-sm" rows={2} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={mode === "reject" ? "Why? (optional, helps the AI learn)" : "What should change? e.g. warmer tone, mention the library (optional)"} />
            <div className="mt-2 flex gap-2">
              <button className="flex-1 rounded-lg border border-slate-300 py-2.5 text-sm font-medium" onClick={() => { setMode(null); setNote(""); }}>Cancel</button>
              {mode === "reject"
                ? <button className="flex-1 rounded-lg bg-red-600 py-2.5 text-sm font-semibold text-white" disabled={busy} onClick={() => act(() => api.post(`/api/posts/${post.id}/reject`, { reason: note }), "Rejected")}>{busy ? <Spinner className="mx-auto" /> : "Reject post"}</button>
                : <button className="flex-1 rounded-lg bg-navy-700 py-2.5 text-sm font-semibold text-white" disabled={busy} onClick={() => act(() => api.post(`/api/posts/${post.id}/regenerate`, { brief: note || undefined }), "Making a new version. You'll get an alert when it's ready.")}>{busy ? <Spinner className="mx-auto" /> : "Make new version"}</button>}
            </div>
          </div>
        )}
        {!mode && (
          <div className="mt-3 space-y-2">
            <button data-testid="m-approve" className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3.5 text-base font-semibold text-white active:bg-emerald-700 disabled:opacity-50" disabled={busy || blocked} onClick={approve}>
              {busy ? <Spinner /> : <CheckCircle2 className="size-5" />} {flagged ? "Approve anyway" : "Approve"}
            </button>
            <div className="flex gap-2">
              <button className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 py-2.5 text-sm font-medium" disabled={busy} onClick={() => setMode("regenerate")}><RefreshCw className="size-4" /> Regenerate</button>
              <button className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 py-2.5 text-sm font-medium text-red-700" disabled={busy} onClick={() => setMode("reject")}><XCircle className="size-4" /> Reject</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function Mobile() {
  const { me, logout } = useAuth();
  const orgName = useOrgName();
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const q = useApi<any>("/api/posts?status=PENDING_APPROVAL,GENERATING&take=60", { refreshMs: 20000 });
  const [gone, setGone] = useState<Record<string, string>>({});
  const items = (q.data?.items ?? []).filter((p: any) => !gone[p.id]);
  const ready = items.filter((p: any) => p.status === "PENDING_APPROVAL");
  const done = (id: string, msg: string) => { setGone((g) => ({ ...g, [id]: msg })); toast(msg, "success"); setTimeout(() => q.reload(), 1500); };

  return (
    <div className="min-h-dvh bg-slate-100 pb-10">
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-navy-800 px-4 py-3 text-white shadow">
        <img src="/icon-192.png" alt="" className="size-8 rounded-lg" />
        <div className="flex-1 leading-tight"><p className="text-[11px] uppercase tracking-wider text-white/70">{orgName}</p><h1 className="text-lg font-semibold">Approvals {ready.length ? `(${ready.length})` : ""}</h1></div>
        <button onClick={() => q.reload()} aria-label="Refresh" className="rounded-lg p-2 hover:bg-white/10"><RefreshCw className="size-5" /></button>
        <button onClick={() => logout()} aria-label="Sign out" className="rounded-lg p-2 hover:bg-white/10"><LogOut className="size-5" /></button>
      </header>
      <main className="mx-auto max-w-lg space-y-4 px-3 pt-3">
        <AlertsCard />
        {q.loading && !q.data ? <div className="flex justify-center p-10"><Spinner className="size-6" /></div> : null}
        {q.error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-900">{q.error}</p>}
        {q.data && !items.length && (
          <div className="rounded-2xl bg-white p-8 text-center text-slate-600 shadow-sm">
            <CheckCircle2 className="mx-auto mb-2 size-10 text-emerald-500" />
            <p className="font-semibold text-slate-800">All caught up</p>
            <p className="mt-1 text-sm">Nothing is waiting for approval. You’ll get an alert when the next post is ready.</p>
          </div>
        )}
        {items.map((p: any) => {
          const focusId = params.get("post") ?? (params.get("day") ? items.find((x: any) => x.scheduledAt && dayKey(x.scheduledAt) === params.get("day"))?.id : null);
          return <PostCard key={`${p.id}:${p.version}`} post={p} highlight={p.id === focusId} onDone={done} />;
        })}
        {Object.keys(gone).length > 0 && <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500"><Send className="size-3.5" /> {Object.keys(gone).length} handled on this phone</p>}
        <p className="pt-2 text-center text-xs text-slate-400">Signed in as {me?.user.name}. Full dashboard: open this site on a computer.</p>
      </main>
    </div>
  );
}
