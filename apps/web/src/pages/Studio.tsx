import { useEffect, useState } from "react";
import { Wand2, Image as ImageIcon, Video, Mic, LayoutTemplate, Save, FilePlus2 } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi, toast } from "../lib/hooks";
import { CATEGORIES, CATEGORY_LABEL, FORMATS, FORMAT_LABEL, LANG_LABEL } from "../lib/labels";
import { PageHeader, Tabs, Card, Field, Spinner, lines } from "../components/ui";
import { MediaPicker } from "../components/MediaPicker";
import { PostDrawer } from "../components/PostDrawer";

type Tab = "caption" | "template" | "image" | "video" | "voice";

export function Studio() {
  const [tab, setTab] = useState<Tab>("caption");
  return (
    <div>
      <PageHeader title="AI Content Studio" subtitle="Write captions, design branded creatives, and generate images, videos and voiceovers. Text on creatives is always rendered by the design engine, never by the image model." />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: "caption", label: <span className="flex items-center gap-1.5"><Wand2 className="size-4" /> Captions</span> },
        { key: "template", label: <span className="flex items-center gap-1.5"><LayoutTemplate className="size-4" /> Templates</span> },
        { key: "image", label: <span className="flex items-center gap-1.5"><ImageIcon className="size-4" /> AI image</span> },
        { key: "video", label: <span className="flex items-center gap-1.5"><Video className="size-4" /> Video / Reel</span> },
        { key: "voice", label: <span className="flex items-center gap-1.5"><Mic className="size-4" /> Voiceover</span> },
      ]} />
      {tab === "caption" && <CaptionTool />}
      {tab === "template" && <TemplateTool />}
      {tab === "image" && <ImageTool />}
      {tab === "video" && <VideoTool />}
      {tab === "voice" && <VoiceTool />}
    </div>
  );
}

function CaptionTool() {
  const [f, setF] = useState({ category: "PARENT_EDUCATION", format: "IMAGE", language: "en", brief: "" });
  const [r, setR] = useState<any>(null);
  const [postId, setPostId] = useState<string | null>(null);
  const { busy, run } = useAction();
  return (
    <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
      <Card title="Brief">
        <div className="space-y-3">
          <Field label="Category"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Format"><select className="input" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value })}>{FORMATS.map((c) => <option key={c} value={c}>{FORMAT_LABEL[c]}</option>)}</select></Field>
            <Field label="Language"><select className="input" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>{Object.entries(LANG_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          </div>
          <Field label="What is it about? (optional)"><textarea className="input min-h-24" value={f.brief} onChange={(e) => setF({ ...f, brief: e.target.value })} placeholder="e.g. Tips for parents to reduce exam stress before half-yearly exams" /></Field>
          <button className="btn-primary w-full" disabled={busy} onClick={() => run(async () => setR(await api.post("/api/studio/caption", { ...f, brief: f.brief || undefined })))}>{busy ? <Spinner /> : <Wand2 className="size-4" />} Write captions</button>
        </div>
      </Card>
      <Card title="Result" actions={r && <span className="text-xs text-slate-500">by {r.provider}{r.model ? ` · ${r.model}` : ""}</span>}>
        {!r ? <p className="muted">Captions appear here. Nothing is saved or published until you create a post.</p> : (
          <div className="space-y-4 text-sm">
            <div><div className="label">Hook</div><p className="font-medium">{r.hook}</p></div>
            <div className="grid gap-4 md:grid-cols-2">
              <div><div className="label">Instagram</div><p className="whitespace-pre-line rounded-lg bg-slate-50 p-3">{r.captionInstagram}</p></div>
              <div><div className="label">Facebook</div><p className="whitespace-pre-line rounded-lg bg-slate-50 p-3">{r.captionFacebook}</p></div>
            </div>
            <div><div className="label">Hashtags</div><p className="text-navy-700">{r.hashtags.join(" ")}</p></div>
            <div className="grid gap-4 md:grid-cols-3"><div><div className="label">On-image headline</div>{r.overlayHeadline}</div><div><div className="label">Subtext</div>{r.overlaySubtext}</div><div><div className="label">CTA</div>{r.cta}</div></div>
            <button className="btn-primary" disabled={busy} onClick={() => run(async () => {
              const p = await api.post("/api/posts", { title: r.hook?.slice(0, 80) || "Studio post", category: f.category, format: f.format, platforms: ["FACEBOOK", "INSTAGRAM"], language: f.language, scheduledAt: new Date(Date.now() + 86400_000).toISOString(), generate: false, captionFacebook: r.captionFacebook, captionInstagram: r.captionInstagram, overlayHeadline: r.overlayHeadline, overlaySubtext: r.overlaySubtext, cta: r.cta });
              await api.patch(`/api/posts/${p.id}`, { hashtags: r.hashtags });
              await api.post(`/api/posts/${p.id}/render`);
              setPostId(p.id);
            }, "Post created. Review it and approve.")}><FilePlus2 className="size-4" /> Create a post from this</button>
          </div>
        )}
      </Card>
      <PostDrawer id={postId} onClose={() => setPostId(null)} />
    </div>
  );
}

function TemplateTool() {
  const t = useApi<any>("/api/studio/templates");
  const [tpl, setTpl] = useState("tip_card");
  const [size, setSize] = useState<"portrait" | "square" | "story">("portrait");
  const [d, setD] = useState({ headline: "Small habits, big futures", subtext: "Ten minutes of reading together every evening", cta: "Visit our campus", label: "Parent tip", bullets: "Read together daily\nTalk about the story\nVisit the library", attribution: "", academicYear: "", classes: "" });
  const [bg, setBg] = useState<any>(null);
  const [pick, setPick] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const { busy, run } = useAction();
  const body = (save: boolean) => ({ template: tpl, size, save, backgroundMediaId: bg?.id, data: { headline: d.headline, subtext: d.subtext || undefined, cta: d.cta || undefined, label: d.label || undefined, bullets: lines(d.bullets).slice(0, 4), attribution: d.attribution || undefined, academicYear: d.academicYear || undefined, classes: d.classes ? d.classes.split(",").map((x) => x.trim()).filter(Boolean) : undefined } });
  const render = () => run(async () => setPreview((await api.post("/api/studio/render", body(false))).preview));
  useEffect(() => { if (d.headline) { const h = setTimeout(render, 400); return () => clearTimeout(h); } }, [tpl, size, bg?.id]);
  const info = t.data?.templates?.[tpl];
  return (
    <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
      <Card title="Design">
        <div className="space-y-3">
          <Field label="Template" hint={info?.description}><select className="input" value={tpl} onChange={(e) => setTpl(e.target.value)}>{t.data && Object.entries(t.data.templates).map(([k, v]: any) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
          <Field label="Size"><select className="input" value={size} onChange={(e) => setSize(e.target.value as never)}><option value="portrait">Portrait feed 1080×1350</option><option value="square">Square 1080×1080</option><option value="story">Story / Reel 1080×1920</option></select></Field>
          {info?.usesBackground && <div><span className="label">Background photo</span><div className="flex items-center gap-2">{bg ? <img src={bg.url} className="size-12 rounded object-cover" alt="" /> : <span className="text-xs text-slate-500">Brand illustration</span>}<button className="btn-secondary text-xs" onClick={() => setPick(true)}>Choose</button>{bg && <button className="btn-ghost text-xs" onClick={() => setBg(null)}>Clear</button>}</div></div>}
          <Field label="Headline"><input className="input" value={d.headline} onChange={(e) => setD({ ...d, headline: e.target.value })} /></Field>
          <Field label="Subtext"><input className="input" value={d.subtext} onChange={(e) => setD({ ...d, subtext: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Label"><input className="input" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} /></Field><Field label="CTA"><input className="input" value={d.cta} onChange={(e) => setD({ ...d, cta: e.target.value })} /></Field></div>
          <Field label="Bullets (one per line, max 4)"><textarea className="input min-h-20" value={d.bullets} onChange={(e) => setD({ ...d, bullets: e.target.value })} /></Field>
          {tpl === "quote" && <Field label="Attribution"><input className="input" value={d.attribution} onChange={(e) => setD({ ...d, attribution: e.target.value })} /></Field>}
          {tpl === "admission_poster" && <div className="grid grid-cols-2 gap-3"><Field label="Academic year"><input className="input" value={d.academicYear} onChange={(e) => setD({ ...d, academicYear: e.target.value })} placeholder="2027-28" /></Field><Field label="Classes (comma separated)"><input className="input" value={d.classes} onChange={(e) => setD({ ...d, classes: e.target.value })} placeholder="Nursery, LKG, UKG" /></Field></div>}
          <div className="flex gap-2"><button className="btn-secondary flex-1" disabled={busy} onClick={render}>{busy && <Spinner />} Update preview</button><button className="btn-primary flex-1" disabled={busy} onClick={() => run(async () => { await api.post("/api/studio/render", body(true)); }, "Saved to the media library")}><Save className="size-4" /> Save</button></div>
        </div>
      </Card>
      <Card title="Preview">{preview ? <img src={preview} alt="Template preview" className="mx-auto max-h-[75vh] rounded-lg shadow" data-testid="template-preview" /> : <p className="muted">Rendering…</p>}</Card>
      <MediaPicker open={pick} onClose={() => setPick(false)} onPick={setBg} />
    </div>
  );
}

function ImageTool() {
  const [prompt, setPrompt] = useState("Indian schoolchildren in a bright science laboratory doing an experiment with their teacher");
  const [size, setSize] = useState("portrait");
  const [res, setRes] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
      <Card title="Prompt">
        <div className="space-y-3">
          <textarea className="input min-h-28" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <select className="input" value={size} onChange={(e) => setSize(e.target.value)}><option value="portrait">Portrait 1080×1350</option><option value="square">Square 1080×1080</option><option value="story">Story 1080×1920</option></select>
          <button className="btn-primary w-full" disabled={busy} onClick={() => run(async () => setRes(await api.post("/api/studio/image", { prompt, size })), "Image saved to the media library")}>{busy ? <Spinner /> : <ImageIcon className="size-4" />} Generate image</button>
          <p className="text-xs text-slate-500">AI images are saved as “AI-generated (illustrative)” and are never presented as real students, teachers or events. Without an image provider configured, a branded illustration is produced instead.</p>
        </div>
      </Card>
      <Card title="Result">{res ? <div><img src={res.media.url} alt="" className="mx-auto max-h-[70vh] rounded-lg" /><p className="mt-2 text-center text-xs text-slate-500">Provider: {res.provider}</p></div> : <p className="muted">The generated image appears here.</p>}</Card>
    </div>
  );
}

function VideoTool() {
  const [prompt, setPrompt] = useState("Morning assembly at an Indian CBSE school, students in uniform, bright sunny day");
  const [img, setImg] = useState<any>(null);
  const [dur, setDur] = useState(6);
  const [pick, setPick] = useState(false);
  const [res, setRes] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
      <Card title="Video">
        <div className="space-y-3">
          <Field label="Prompt (text-to-video)"><textarea className="input min-h-24" value={prompt} onChange={(e) => setPrompt(e.target.value)} /></Field>
          <div><span className="label">Start image (image-to-video, optional)</span><div className="flex items-center gap-2">{img && <img src={img.url} className="size-12 rounded object-cover" alt="" />}<button className="btn-secondary text-xs" onClick={() => setPick(true)}>Choose</button>{img && <button className="btn-ghost text-xs" onClick={() => setImg(null)}>Clear</button>}</div></div>
          <Field label={`Length: ${dur}s`}><input type="range" min={3} max={30} value={dur} onChange={(e) => setDur(+e.target.value)} className="w-full" /></Field>
          <button className="btn-primary w-full" disabled={busy} onClick={() => run(async () => setRes(await api.post("/api/studio/video", { prompt, imageMediaId: img?.id, durationSec: dur })), "Video saved")}>{busy ? <Spinner /> : <Video className="size-4" />} Generate video</button>
          <p className="text-xs text-slate-500">Uses your configured video provider. Without one, the built-in FFmpeg engine makes an animated branded Reel at no cost. Rendering can take a minute.</p>
        </div>
      </Card>
      <Card title="Result">{res ? <div><video src={res.media.url} controls className="mx-auto max-h-[70vh] rounded-lg" /><p className="mt-2 text-center text-xs text-slate-500">Provider: {res.provider}</p></div> : <p className="muted">The video appears here.</p>}</Card>
      <MediaPicker open={pick} onClose={() => setPick(false)} onPick={setImg} />
    </div>
  );
}

function VoiceTool() {
  const [text, setText] = useState("Namaste parents! Aaj ek chhoti si tip: roz das minute bachchon ke saath padhiye.");
  const [lang, setLang] = useState("hinglish");
  const [res, setRes] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
      <Card title="Voiceover">
        <div className="space-y-3">
          <textarea className="input min-h-28" value={text} onChange={(e) => setText(e.target.value)} />
          <select className="input" value={lang} onChange={(e) => setLang(e.target.value)}>{Object.entries(LANG_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <button className="btn-primary w-full" disabled={busy} onClick={async () => { const r = await run(() => api.post("/api/studio/voice", { text, language: lang }), "Voiceover saved"); if (r) setRes(r); else toast("Add the free Azure Speech key in Settings → AI providers to enable voiceovers (see docs/CREDENTIALS_PLAN.md).", "info"); }}>{busy ? <Spinner /> : <Mic className="size-4" />} Generate voiceover</button>
        </div>
      </Card>
      <Card title="Result">{res ? <audio src={res.media.url} controls className="w-full" /> : <p className="muted">The audio appears here.</p>}</Card>
    </div>
  );
}
