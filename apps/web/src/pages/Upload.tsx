import { useOrgName } from "../components/OrgMark";
import { useRef, useState } from "react";
import { Camera, CheckCircle2, Clock, ImagePlus, LogOut, ShieldAlert, UploadCloud, XCircle } from "lucide-react";
import { useAuth } from "../lib/auth";
import { useApi } from "../lib/hooks";
import { Spinner } from "../components/ui";

/**
 * Phone-first upload page for staff (and anyone with media:upload). Staff uploads are saved as real school
 * photos and wait in Media Library → "Waiting for review" until an editor/admin approves them.
 */

const EVENTS = ["Classroom", "Sports", "Assembly", "Library", "Science lab", "Computer lab", "Art & craft", "Music & dance", "Festival", "Annual function", "Competition", "Prize / achievement", "Trip", "Campus", "Teachers", "Parents meeting"];

type Item = { file: File; url: string; status: "waiting" | "uploading" | "done" | "error"; progress: number; error?: string };

function uploadOne(file: File, fields: Record<string, string>, csrf: string, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fd.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/media");
    xhr.withCredentials = true;
    xhr.setRequestHeader("x-csrf-token", csrf);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = `Upload failed (${xhr.status})`;
      try { msg = JSON.parse(xhr.responseText).message ?? msg; } catch { /* keep default */ }
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error("No connection. Check the internet and try again."));
    xhr.send(fd);
  });
}

export function Upload() {
  const { me, logout } = useAuth();
  const orgName = useOrgName();
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [events, setEvents] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [students, setStudents] = useState<"" | "no" | "yes">("");
  const [consent, setConsent] = useState<"" | "yes" | "no">("");
  const [consentRef, setConsentRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const mine = useApi<any>("/api/media?mine=true&take=12");

  const add = (list: FileList | null) => {
    if (!list) return;
    const next = Array.from(list).slice(0, 30).map((file) => ({ file, url: URL.createObjectURL(file), status: "waiting" as const, progress: 0 }));
    setItems((cur) => [...cur.filter((i) => i.status !== "done"), ...next].slice(0, 30));
    setMsg(null);
  };
  const patch = (i: number, p: Partial<Item>) => setItems((cur) => cur.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const ready = items.some((i) => i.status === "waiting" || i.status === "error") && students !== "" && (students === "no" || consent !== "");
  const send = async () => {
    setBusy(true); setMsg(null);
    const fields: Record<string, string> = {
      tags: events.map((e) => e.toLowerCase()).join(","),
      title: [events.join(", "), note].filter(Boolean).join(" — ").slice(0, 190) || "Staff photo",
      description: note,
      containsIdentifiableStudents: String(students === "yes"),
      consentDocumented: String(students === "yes" && consent === "yes"),
      ...(consentRef ? { consentReference: consentRef } : {}),
    };
    let ok = 0;
    for (let i = 0; i < items.length; i++) {
      if (items[i].status === "done") continue;
      patch(i, { status: "uploading", progress: 0, error: undefined });
      try {
        await uploadOne(items[i].file, fields, me!.csrfToken, (p) => patch(i, { progress: p }));
        patch(i, { status: "done", progress: 100 }); ok++;
      } catch (e) {
        patch(i, { status: "error", error: (e as Error).message });
      }
    }
    setBusy(false);
    mine.reload();
    setMsg(ok ? `${ok} uploaded. Thank you! They will be checked before use.` : "Nothing was uploaded. See the errors above.");
  };

  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-sm ${on ? "border-navy-700 bg-navy-700 text-white" : "border-slate-300 bg-white text-slate-700"}`;

  return (
    <div className="min-h-full bg-slate-50 pb-28">
      <header className="sticky top-0 z-10 flex items-center justify-between bg-navy-900 px-4 py-3 text-white">
        <div><div className="font-semibold">{orgName}</div><div className="text-xs text-white/70">Photo upload · {me?.user.name}</div></div>
        <button className="flex items-center gap-1 text-sm text-white/80" onClick={() => logout()}><LogOut className="size-4" /> Sign out</button>
      </header>

      <main className="mx-auto max-w-lg space-y-5 p-4">
        <section className="grid grid-cols-2 gap-3">
          <button type="button" data-testid="take-photo" onClick={() => camera.current?.click()} className="flex flex-col items-center gap-2 rounded-2xl bg-navy-700 p-5 text-white shadow active:scale-95">
            <Camera className="size-9" /><span className="font-semibold">Take photo</span>
          </button>
          <button type="button" data-testid="choose-gallery" onClick={() => gallery.current?.click()} className="flex flex-col items-center gap-2 rounded-2xl bg-white p-5 text-navy-800 shadow ring-1 ring-slate-200 active:scale-95">
            <ImagePlus className="size-9" /><span className="font-semibold">From gallery</span>
          </button>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple className="hidden" data-testid="gallery-input" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </section>

        {items.length > 0 && (
          <section className="grid grid-cols-3 gap-2" data-testid="selected">
            {items.map((it, i) => (
              <div key={it.url} className="relative aspect-square overflow-hidden rounded-xl bg-slate-200">
                {it.file.type.startsWith("video/") ? <video src={it.url} className="size-full object-cover" muted /> : <img src={it.url} alt="" className="size-full object-cover" />}
                {it.status === "uploading" && <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/20"><div className="h-full bg-amber-400" style={{ width: `${it.progress}%` }} /></div>}
                {it.status === "done" && <CheckCircle2 className="absolute right-1 top-1 size-6 rounded-full bg-white text-emerald-600" />}
                {it.status === "error" && <div className="absolute inset-0 flex items-center justify-center bg-red-700/80 p-1 text-center text-[11px] text-white">{it.error}</div>}
                {it.status === "waiting" && !busy && <button type="button" aria-label="Remove" onClick={() => setItems((c) => c.filter((_, j) => j !== i))} className="absolute right-1 top-1"><XCircle className="size-6 rounded-full bg-white text-slate-600" /></button>}
              </div>
            ))}
          </section>
        )}

        <section className="space-y-2">
          <h2 className="font-semibold">What is happening? <span className="font-normal text-slate-500">(tap all that fit)</span></h2>
          <div className="flex flex-wrap gap-2">
            {EVENTS.map((e) => <button type="button" key={e} className={chip(events.includes(e))} onClick={() => setEvents((c) => (c.includes(e) ? c.filter((x) => x !== e) : [...c, e]))}>{e}</button>)}
          </div>
          <input className="input" placeholder="Short note, e.g. Class 5 science model day" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </section>

        <section className="space-y-2 rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
          <h2 className="flex items-center gap-2 font-semibold"><ShieldAlert className="size-5 text-amber-700" /> Can students' faces be recognised?</h2>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" data-testid="students-no" className={chip(students === "no")} onClick={() => setStudents("no")}>No (backs, hands, far away, or no students)</button>
            <button type="button" data-testid="students-yes" className={chip(students === "yes")} onClick={() => setStudents("yes")}>Yes, faces are clear</button>
          </div>
          {students === "yes" && (
            <div className="space-y-2">
              <p className="text-sm">Does the school have written photo permission from these students' parents?</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={chip(consent === "yes")} onClick={() => setConsent("yes")}>Yes, permission on file</button>
                <button type="button" className={chip(consent === "no")} onClick={() => setConsent("no")}>No / not sure</button>
              </div>
              {consent === "yes" && <input className="input" placeholder="Where is it recorded? e.g. consent register p. 12" value={consentRef} onChange={(e) => setConsentRef(e.target.value)} />}
              {consent === "no" && <p className="text-sm text-amber-800">That's fine. Upload anyway: the photo is kept but will not be posted until permission is recorded.</p>}
            </div>
          )}
        </section>

        {msg && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 ring-1 ring-emerald-200" role="status">{msg}</p>}

        <section>
          <h2 className="mb-2 font-semibold">My recent uploads</h2>
          {!mine.data ? <Spinner /> : !mine.data.items.length ? <p className="text-sm text-slate-500">Nothing yet.</p> : (
            <div className="grid grid-cols-4 gap-2">
              {mine.data.items.map((m: any) => (
                <div key={m.id} className="relative aspect-square overflow-hidden rounded-lg bg-slate-200">
                  {m.kind === "image" ? <img src={m.url} alt="" className="size-full object-cover" /> : <div className="flex size-full items-center justify-center text-xs">video</div>}
                  <span className={`absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 py-0.5 text-[10px] text-white ${m.approvedForUse ? "bg-emerald-600" : m.tags.includes("needs-review") ? "bg-slate-600" : "bg-red-600"}`}>
                    {m.approvedForUse ? <><CheckCircle2 className="size-3" /> approved</> : m.tags.includes("needs-review") ? <><Clock className="size-3" /> in review</> : "needs permission"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white p-3">
        <button type="button" data-testid="upload-send" disabled={!ready || busy} onClick={send} className="btn-primary mx-auto flex w-full max-w-lg justify-center py-3 text-base disabled:opacity-50">
          {busy ? <Spinner /> : <UploadCloud className="size-5" />}
          {items.filter((i) => i.status !== "done").length ? `Upload ${items.filter((i) => i.status !== "done").length} file${items.filter((i) => i.status !== "done").length > 1 ? "s" : ""}` : "Choose photos first"}
        </button>
        {items.length > 0 && students === "" && <p className="mt-1 text-center text-xs text-slate-500">Answer the face question to continue.</p>}
      </div>
    </div>
  );
}
