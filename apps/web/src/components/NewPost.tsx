import { useState } from "react";
import { api } from "../lib/api";
import { useAction } from "../lib/hooks";
import { CATEGORIES, CATEGORY_LABEL, FORMATS, FORMAT_LABEL, LANG_LABEL, PLATFORM_LABEL } from "../lib/labels";
import { fromIstInput, toIstInput } from "../lib/format";
import { Modal, Field } from "./ui";

export function NewPostModal({ open, onClose, onCreated, defaultAt }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; defaultAt?: Date }) {
  const [f, setF] = useState({ category: "PARENT_EDUCATION", format: "IMAGE", platforms: ["FACEBOOK", "INSTAGRAM"], language: "en", brief: "", when: toIstInput(defaultAt ?? new Date(Date.now() + 86400_000)) });
  const { busy, run } = useAction();
  const submit = () => run(async () => {
    const p = await api.post("/api/posts", { title: `${CATEGORY_LABEL[f.category]} ${FORMAT_LABEL[f.format].toLowerCase()}`, category: f.category, format: f.format, platforms: f.platforms, language: f.language, brief: f.brief || undefined, scheduledAt: f.when ? fromIstInput(f.when) : undefined, generate: true });
    onCreated(p.id);
    onClose();
  }, "The AI is creating the post");
  return (
    <Modal open={open} onClose={onClose} title="New post"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.platforms.length} onClick={submit}>Create with AI</button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Category"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></Field>
        <Field label="Format"><select className="input" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value })}>{FORMATS.map((c) => <option key={c} value={c}>{FORMAT_LABEL[c]}</option>)}</select></Field>
        <Field label="Language"><select className="input" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>{Object.entries(LANG_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Publish at (IST)"><input type="datetime-local" className="input" value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} /></Field>
      </div>
      <div className="mt-3 flex gap-4 text-sm">{["FACEBOOK", "INSTAGRAM"].map((p) => <label key={p} className="flex items-center gap-1.5"><input type="checkbox" checked={f.platforms.includes(p)} onChange={(e) => setF({ ...f, platforms: e.target.checked ? [...f.platforms, p] : f.platforms.filter((x) => x !== p) })} />{PLATFORM_LABEL[p]}</label>)}</div>
      <div className="mt-3"><Field label="Brief (optional)" hint="What should the post be about? The AI follows the safety policy and never invents fees, dates or results."><textarea className="input min-h-20" value={f.brief} onChange={(e) => setF({ ...f, brief: e.target.value })} placeholder="e.g. Invite parents to see our new science lab during the open day" /></Field></div>
    </Modal>
  );
}
