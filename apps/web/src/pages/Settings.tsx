import { useEffect, useState } from "react";
import { Save, Plus, KeyRound, FlaskConical, Trash2, Bot, Hand, Copy } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi, toast } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtUsd, fmtNum } from "../lib/format";
import { CATEGORY_LABEL } from "../lib/labels";
import { PageHeader, Card, Loading, Badge, Modal, Field, Toggle, Tabs, StatusBadge } from "../components/ui";
import { Bars } from "../components/Charts";

export function Settings() {
  const [tab, setTab] = useState<"general" | "providers" | "health">("general");
  return (
    <div>
      <PageHeader title="Settings" subtitle="Operating mode, content strategy, AI providers and system health." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "general", label: "Mode & strategy" }, { key: "providers", label: "AI providers & costs" }, { key: "health", label: "System health" }]} />
      {tab === "general" && <General />}
      {tab === "providers" && <Providers />}
      {tab === "health" && <Health />}
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function General() {
  const q = useApi<any>("/api/settings");
  const [s, setS] = useState<any>(null);
  const [token, setToken] = useState<string | null>(null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  useEffect(() => { if (q.data) setS(q.data); }, [q.data]);
  if (!s) return <Loading />;
  const mixTotal = Object.values(s.categoryMix as Record<string, number>).reduce((a, b) => a + b, 0);
  const langTotal = s.defaultLanguageMix.en + s.defaultLanguageMix.hi + s.defaultLanguageMix.hinglish;
  const save = (patch?: any) => run(async () => {
    const body = patch ?? { categoryMix: s.categoryMix, admissionSeasonBoost: s.admissionSeasonBoost, admissionSeasonMonths: s.admissionSeasonMonths, autoAdjustMix: s.autoAdjustMix, generateAheadHours: s.generateAheadHours, planAheadDays: s.planAheadDays, missedGraceMinutes: s.missedGraceMinutes, maxPublishAttempts: s.maxPublishAttempts, defaultLanguageMix: s.defaultLanguageMix, maxHashtags: s.maxHashtags, requireApprovalForAdmissions: s.requireApprovalForAdmissions, visualSource: s.visualSource ?? "stock_first", fbWhatsappButton: s.fbWhatsappButton ?? true, postingHours: s.postingHours ?? { start: 7, end: 21 }, defaultLinkUrl: s.defaultLinkUrl || null };
    setS(await api.put("/api/settings", body));
  }, "Settings saved");
  const num = (k: string, label: string, hint?: string, min = 0, max = 10000) => <Field label={label} hint={hint}><input type="number" min={min} max={max} className="input" value={s[k]} onChange={(e) => setS({ ...s, [k]: +e.target.value })} /></Field>;
  return (
    <fieldset disabled={!can("settings:edit")} className="space-y-5">
      <Card title="Operating mode">
        <div className="grid gap-3 md:grid-cols-2">
          {[["approval", Hand, "Approval mode", "The AI prepares every post and waits for you to approve, edit, reschedule or reject it."], ["autonomous", Bot, "Autonomous mode", "The AI researches, creates, schedules and publishes on its own. Posts that fail the safety policy still wait for you."]].map(([k, Icon, t, d]: any) => (
            <button key={k} type="button" data-testid={`mode-${k}`} onClick={() => save({ operatingMode: k })} className={`rounded-xl border-2 p-4 text-left transition ${s.operatingMode === k ? "border-navy-700 bg-navy-50" : "border-slate-200 hover:border-slate-300"}`}>
              <div className="flex items-center gap-2 font-semibold"><Icon className="size-5" /> {t} {s.operatingMode === k && <Badge className="bg-navy-800 text-white">active</Badge>}</div>
              <p className="mt-1 text-sm text-slate-600">{d}</p>
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">In both modes the agent never spends money on ads, never states unapproved results, fees, dates, discounts or scholarships, never promises admission, never posts student personal data, political or controversial content, competitor comparisons or testimonials, and never presents AI images as real.</p>
      </Card>

      <Card title={`Content mix (${mixTotal}%)`} actions={<Toggle checked={s.autoAdjustMix} onChange={(v) => setS({ ...s, autoAdjustMix: v })} label="Let the weekly review adjust it (±20%)" />}>
        <div className="grid gap-x-8 gap-y-3 md:grid-cols-2">{Object.keys(s.categoryMix).map((k) => (
          <label key={k} className="grid grid-cols-[11rem_1fr_3rem] items-center gap-3 text-sm"><span>{CATEGORY_LABEL[k]}</span><input type="range" min={0} max={50} value={s.categoryMix[k]} onChange={(e) => setS({ ...s, categoryMix: { ...s.categoryMix, [k]: +e.target.value } })} /><span className="text-right tabular-nums">{s.categoryMix[k]}%</span></label>
        ))}</div>
        <div className="mt-4 grid gap-4 md:grid-cols-[1fr_200px]">
          <div><span className="label">Admission season months (admissions content boosted)</span><div className="flex flex-wrap gap-1">{MONTHS.map((m, i) => <button key={m} type="button" onClick={() => setS({ ...s, admissionSeasonMonths: s.admissionSeasonMonths.includes(i + 1) ? s.admissionSeasonMonths.filter((x: number) => x !== i + 1) : [...s.admissionSeasonMonths, i + 1] })} className={`rounded-lg border px-2 py-1 text-xs ${s.admissionSeasonMonths.includes(i + 1) ? "border-amber-500 bg-amber-100" : "border-slate-300"}`}>{m}</button>)}</div></div>
          <Field label={`Season boost ×${s.admissionSeasonBoost}`}><input type="range" min={1} max={3} step={0.1} value={s.admissionSeasonBoost} onChange={(e) => setS({ ...s, admissionSeasonBoost: +e.target.value })} className="w-full" /></Field>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={`Language mix (${langTotal}%)`}>
          {(["en", "hinglish", "hi"] as const).map((k) => <label key={k} className="mb-2 grid grid-cols-[6rem_1fr_3rem] items-center gap-3 text-sm"><span>{{ en: "English", hinglish: "Hinglish", hi: "Hindi" }[k]}</span><input type="range" min={0} max={100} value={s.defaultLanguageMix[k]} onChange={(e) => setS({ ...s, defaultLanguageMix: { ...s.defaultLanguageMix, [k]: +e.target.value } })} /><span className="text-right tabular-nums">{s.defaultLanguageMix[k]}%</span></label>)}
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="Max hashtags on Facebook"><input type="number" min={0} max={10} className="input" value={s.maxHashtags.FACEBOOK} onChange={(e) => setS({ ...s, maxHashtags: { ...s.maxHashtags, FACEBOOK: +e.target.value } })} /></Field>
            <Field label="Max hashtags on Instagram"><input type="number" min={0} max={30} className="input" value={s.maxHashtags.INSTAGRAM} onChange={(e) => setS({ ...s, maxHashtags: { ...s.maxHashtags, INSTAGRAM: +e.target.value } })} /></Field>
          </div>
          <div className="mt-3"><Field label="Pictures when no school photo matches" hint="Approved real school photos are always used first. Stock and AI pictures are labelled on the creative."><select className="input" data-testid="visual-source" value={s.visualSource ?? "stock_first"} onChange={(e) => setS({ ...s, visualSource: e.target.value })}>
            <option value="stock_first">Real stock photos & video first (Pexels/Pixabay), then AI images</option>
            <option value="ai_first">AI images first (Cloudflare FLUX), then stock photos</option>
          </select></Field></div>
          <div className="mt-3"><Toggle checked={s.fbWhatsappButton ?? true} onChange={(v) => setS({ ...s, fbWhatsappButton: v })} label="WhatsApp button on Facebook image and carousel posts (tapping it, or the picture, opens WhatsApp with your Page's linked number)" /></div>
        </Card>
        <Card title="Scheduling engine">
          <div className="grid grid-cols-2 gap-3">
            {num("planAheadDays", "Plan calendar ahead (days)", undefined, 3, 60)}
            {num("generateAheadHours", "Create content ahead (hours)", "Gives you time to review", 6, 336)}
            {num("missedGraceMinutes", "Late-post window (minutes)", "After this a post is marked missed instead of posting late", 15, 1440)}
            {num("maxPublishAttempts", "Max publishing attempts", "Retries use exponential backoff", 1, 12)}
            <Field label="Posting hours start (IST, 0–23)" hint="Nothing is published before this hour"><input type="number" min={0} max={23} className="input" value={(s.postingHours ?? { start: 7 }).start} onChange={(e) => setS({ ...s, postingHours: { ...(s.postingHours ?? { start: 7, end: 21 }), start: +e.target.value } })} /></Field>
            <Field label="Posting hours end (IST, 1–24)" hint="Nothing is published after this hour; earlier posts wait for the next morning"><input type="number" min={1} max={24} className="input" value={(s.postingHours ?? { end: 21 }).end} onChange={(e) => setS({ ...s, postingHours: { ...(s.postingHours ?? { start: 7, end: 21 }), end: +e.target.value } })} /></Field>
          </div>
          <div className="mt-3"><Field label="Default link for Facebook captions" hint="Website or admission form. Tracked with UTM tags."><input className="input" value={s.defaultLinkUrl ?? ""} onChange={(e) => setS({ ...s, defaultLinkUrl: e.target.value })} placeholder="https://" /></Field></div>
          <div className="mt-3"><Toggle checked={s.requireApprovalForAdmissions} onChange={(v) => setS({ ...s, requireApprovalForAdmissions: v })} label="Always ask approval for admissions posts, even in autonomous mode" /></div>
        </Card>
      </div>
      <button className="btn-primary" disabled={busy} onClick={() => save()}><Save className="size-4" /> Save strategy settings</button>

      <Card title="Enquiry webhook (website form → enquiries)">
        <p className="text-sm text-slate-600">Your website's admission form can send enquiries to <code className="rounded bg-slate-100 px-1">POST /api/public/enquiry</code> with the header <code className="rounded bg-slate-100 px-1">x-webhook-token</code>. Only the last 4 digits of the phone number are stored.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm">Status: {s.enquiryWebhookEnabled ? <Badge className="bg-emerald-100 text-emerald-800">enabled ({s.enquiryWebhookToken})</Badge> : <Badge className="bg-slate-100">disabled</Badge>}</span>
          <button className="btn-secondary" onClick={() => run(async () => { const r = await api.post("/api/settings/enquiry-webhook-token"); setToken(r.token); q.reload(); })}><KeyRound className="size-4" /> {s.enquiryWebhookEnabled ? "Rotate token" : "Create token"}</button>
          {s.enquiryWebhookEnabled && <button className="btn-ghost text-red-700" onClick={() => run(async () => { await api.del("/api/settings/enquiry-webhook-token"); q.reload(); }, "Webhook disabled")}>Disable</button>}
        </div>
        {token && <div className="mt-3 flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm"><code className="break-all">{token}</code><button className="btn-ghost p-1" onClick={() => { navigator.clipboard.writeText(token); toast("Copied", "success"); }} aria-label="Copy"><Copy className="size-4" /></button><span className="text-xs text-amber-900">Copy it now. It will not be shown again.</span></div>}
      </Card>
    </fieldset>
  );
}

function Providers() {
  const q = useApi<any[]>("/api/providers");
  const cat = useApi<any[]>("/api/providers/catalog");
  const usage = useApi<any>("/api/providers/usage?days=30");
  const [add, setAdd] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const { can } = useAuth();
  const { busy, run } = useAction();
  const caps = ["text", "image", "video", "voice", "stock"];
  const CAP_LABEL: Record<string, string> = { text: "Text (captions, strategy, research)", image: "Images", video: "Video / Reels", voice: "Voiceover", stock: "Stock photos & video (real footage, free licence)" };
  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">Providers are tried in priority order (lowest number first). A paid provider is never used unless “Allow paid usage” is ticked, and stops at its monthly cost limit. When a free quota runs out the next provider is used; if none is left you get an alert. Built-in providers are free and work offline. API keys are encrypted and never shown again. <strong>To use a paid AI service:</strong> Add provider, pick it (or “➕ Other provider” at the end of the list and type its name, address, model and key), choose Cost “Paid”, set a monthly $ limit and tick “Allow paid usage”.</div>
      {usage.data && <div className="grid gap-3 md:grid-cols-4"><Card title="AI cost this month"><div className="text-2xl font-semibold">{fmtUsd(usage.data.monthCostUsd)}</div></Card><Card title="Calls (30 days)" className="md:col-span-3"><Bars data={usage.data.byProvider.map((p: any) => ({ label: `${p.provider} · ${p.capability}`, value: p.calls, sub: fmtUsd(p.costUsd) }))} format={fmtNum} /></Card></div>}
      {can("providers:manage") && <button className="btn-primary" onClick={() => setAdd({ capability: "text", provider: "anthropic", label: "", apiKey: "", model: "", extra: {}, priority: 0, allowPaid: false, dailyLimit: "", monthlyLimit: "", monthlyCostLimitUsd: "" })}><Plus className="size-4" /> Add provider</button>}
      {!q.data ? <Loading /> : caps.map((c) => (
        <Card key={c} title={CAP_LABEL[c]} pad={false}>
          <table className="table"><thead><tr><th>Priority</th><th>Provider</th><th>Model</th><th>Key</th><th>Cost</th><th>Usage</th><th>Status</th><th /></tr></thead>
            <tbody>{(q.data ?? []).filter((p) => p.capability === c).map((p) => (
              <tr key={p.id} className={p.enabled ? "" : "opacity-50"}>
                <td className="tabular-nums">{p.priority}</td>
                <td><div className="font-medium">{p.label}</div><div className="text-xs text-slate-500">{p.provider}{p.builtin && " · built-in"}</div></td>
                <td className="text-xs">{p.model ?? "—"}</td>
                <td className="font-mono text-xs">{p.hasKey ? p.keyHint : "—"}</td>
                <td className="text-xs">{p.isFree ? <Badge className="bg-emerald-100 text-emerald-800">free</Badge> : <Badge className={p.allowPaid ? "bg-amber-100 text-amber-900" : "bg-slate-100"}>{p.allowPaid ? "paid · allowed" : "paid · not allowed"}</Badge>}{p.monthlyCostLimitUsd != null && <div>limit {fmtUsd(p.monthlyCostLimitUsd)}/mo</div>}</td>
                <td className="text-xs tabular-nums">today {p.usage.dailyUsed}{p.dailyLimit != null && `/${p.dailyLimit}`}<br />month {p.usage.monthlyUsed}{p.monthlyLimit != null && `/${p.monthlyLimit}`} · {fmtUsd(p.usage.monthlyCostUsd)}</td>
                <td className="text-xs">{p.blockedReason ? <span className="text-amber-800">{p.blockedReason.replace(`${p.label}: `, "")}</span> : <StatusBadge status="CONNECTED" />}</td>
                <td className="whitespace-nowrap">{can("providers:manage") && <>
                  <button className="btn-ghost p-1 text-xs" title="Test with one small call" disabled={busy} onClick={() => run(async () => { const r = await api.post(`/api/providers/${p.id}/test`); toast(r.message, r.ok ? "success" : "error"); q.reload(); usage.reload(); })}><FlaskConical className="size-4" /></button>
                  <button className="btn-ghost p-1 text-xs" onClick={() => setEdit({ ...p, apiKey: "", dailyLimit: p.dailyLimit ?? "", monthlyLimit: p.monthlyLimit ?? "", monthlyCostLimitUsd: p.monthlyCostLimitUsd ?? "" })}>Edit</button>
                  {!p.builtin && <button className="btn-ghost p-1" aria-label="Delete" onClick={() => run(async () => { await api.del(`/api/providers/${p.id}`); q.reload(); }, "Provider removed")}><Trash2 className="size-4" /></button>}
                </>}</td>
              </tr>
            ))}</tbody></table>
        </Card>
      ))}
      {usage.data?.recentFailures?.length > 0 && <Card title="Recent AI failures"><ul className="space-y-1 text-xs">{usage.data.recentFailures.map((f: any, i: number) => <li key={i}><strong>{f.providerName}</strong> ({f.purpose}): {f.error}</li>)}</ul></Card>}

      <Modal open={!!add} onClose={() => setAdd(null)} title="Add AI provider"
        footer={<><button className="btn-secondary" onClick={() => setAdd(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={() => run(async () => {
          const entry = (cat.data ?? []).find((x) => x.provider === add.provider);
          await api.post("/api/providers", { capability: add.capability, provider: add.provider, label: add.label || (entry?.custom ? "" : entry?.name), isFree: add.isFree ?? undefined, apiKey: add.apiKey || undefined, model: add.model || undefined, extra: Object.keys(add.extra).length ? add.extra : undefined, priority: +add.priority, allowPaid: add.allowPaid, dailyLimit: add.dailyLimit === "" ? null : +add.dailyLimit, monthlyLimit: add.monthlyLimit === "" ? null : +add.monthlyLimit, monthlyCostLimitUsd: add.monthlyCostLimitUsd === "" ? undefined : +add.monthlyCostLimitUsd });
          setAdd(null); q.reload();
        }, "Provider added. Use Test to check it.")}>Add</button></>}>
        {add && cat.data && (() => {
          const entry = cat.data.find((x) => x.provider === add.provider);
          return <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Capability"><select className="input" value={add.capability} onChange={(e) => { const cap = e.target.value; const first = cat.data!.find((x) => x.capabilities.includes(cap) && x.needsKey); setAdd({ ...add, capability: cap, provider: first?.provider ?? add.provider }); }}>{caps.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
              <Field label="Provider"><select className="input" value={add.provider} onChange={(e) => setAdd({ ...add, provider: e.target.value, extra: {}, isFree: undefined, loadedModels: undefined })}>{cat.data.filter((x) => x.capabilities.includes(add.capability)).map((x) => <option key={x.provider} value={x.provider}>{x.name}</option>)}</select></Field>
            </div>
            {entry && <p className="rounded bg-slate-50 p-2 text-xs text-slate-600">{entry.costHint} {entry.notes} {entry.signupUrl && <a className="text-navy-700 underline" href={entry.signupUrl} target="_blank" rel="noreferrer">Get a key</a>}</p>}
            <Field label={entry?.custom ? "Provider name" : "Label"} hint={entry?.custom ? "For example: Qwen, Kimi, Fireworks, a company's own AI service" : undefined}><input className="input" value={add.label} onChange={(e) => setAdd({ ...add, label: e.target.value })} placeholder={entry?.custom ? "Name of the AI provider" : entry?.name} /></Field>
            {entry?.extraFields?.map((f: any) => <Field key={f.key} label={f.label}><input className="input" value={add.extra[f.key] ?? ""} onChange={(e) => setAdd({ ...add, extra: { ...add.extra, [f.key]: e.target.value } })} placeholder={f.key === "baseUrl" ? (entry?.baseUrl ?? "https://…") : undefined} /></Field>)}
            {entry?.needsKey && <Field label="API key"><input type="password" autoComplete="off" className="input" value={add.apiKey} onChange={(e) => setAdd({ ...add, apiKey: e.target.value })} /></Field>}
            <div className="grid grid-cols-2 gap-3">
              <Field label={entry?.custom || (entry?.listsModels && !entry?.defaultModel?.[add.capability]) ? "Model (required)" : "Model"}>
                <div className="flex gap-1">
                  <input className="input" list="model-options" value={add.model} onChange={(e) => setAdd({ ...add, model: e.target.value })} placeholder={entry?.defaultModel?.[add.capability] ?? (entry?.custom ? "model name" : "default")} />
                  {entry?.listsModels && <button type="button" className="btn-secondary whitespace-nowrap text-xs" disabled={busy || !add.apiKey} title={add.apiKey ? "Ask the provider which models this key can use" : "Enter the API key first"} onClick={() => run(async () => {
                    const r = await api.post("/api/providers/models", { provider: add.provider, apiKey: add.apiKey, baseUrl: add.extra.baseUrl || undefined });
                    setAdd((a: any) => ({ ...a, loadedModels: r.models }));
                    toast(r.listed ? `${r.models.length} models found` : `Could not list models${r.error ? `: ${r.error}` : ""}`, r.listed ? "success" : "error");
                  })}>Load models</button>}
                </div>
                <datalist id="model-options">{[...(entry?.models?.[add.capability] ?? []), ...(add.loadedModels ?? [])].filter((m: string, i: number, arr: string[]) => arr.indexOf(m) === i).map((m: string) => <option key={m} value={m} />)}</datalist>
              </Field>
              <Field label="Priority (0 = first)"><input type="number" className="input" value={add.priority} onChange={(e) => setAdd({ ...add, priority: e.target.value })} /></Field>
            </div>
            <Field label="Cost"><select className="input" value={(add.isFree ?? entry?.isFreeDefault) ? "free" : "paid"} onChange={(e) => setAdd({ ...add, isFree: e.target.value === "free" })}><option value="free">Free (this key can never be charged)</option><option value="paid">Paid (charges per use)</option></select></Field>
            <div className="grid grid-cols-3 gap-3"><Field label="Daily limit"><input type="number" className="input" value={add.dailyLimit} onChange={(e) => setAdd({ ...add, dailyLimit: e.target.value })} /></Field><Field label="Monthly limit"><input type="number" className="input" value={add.monthlyLimit} onChange={(e) => setAdd({ ...add, monthlyLimit: e.target.value })} /></Field><Field label="Monthly $ limit"><input type="number" className="input" value={add.monthlyCostLimitUsd} onChange={(e) => setAdd({ ...add, monthlyCostLimitUsd: e.target.value })} placeholder={(add.isFree ?? entry?.isFreeDefault) ? "" : "10"} /></Field></div>
            {!(add.isFree ?? entry?.isFreeDefault) && <Toggle checked={add.allowPaid} onChange={(v) => setAdd({ ...add, allowPaid: v })} label="Allow paid usage (up to the monthly $ limit)" />}
          </div>;
        })()}
      </Modal>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Edit ${edit?.label ?? ""}`}
        footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={() => run(async () => {
          await api.patch(`/api/providers/${edit.id}`, { label: edit.label, model: edit.model || undefined, priority: +edit.priority, enabled: edit.enabled, allowPaid: edit.allowPaid, isFree: edit.isFree, dailyLimit: edit.dailyLimit === "" ? null : +edit.dailyLimit, monthlyLimit: edit.monthlyLimit === "" ? null : +edit.monthlyLimit, monthlyCostLimitUsd: edit.monthlyCostLimitUsd === "" ? null : +edit.monthlyCostLimitUsd, ...(edit.apiKey ? { apiKey: edit.apiKey } : {}) });
          setEdit(null); q.reload();
        }, "Saved")}>Save</button></>}>
        {edit && <div className="space-y-3">
          <Field label="Label"><input className="input" value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} /></Field>
          {!edit.builtin && <Field label="Replace API key" hint={edit.hasKey ? `Current key ${edit.keyHint}` : "No key stored"}><input type="password" autoComplete="off" className="input" value={edit.apiKey} onChange={(e) => setEdit({ ...edit, apiKey: e.target.value })} placeholder="Leave empty to keep the current key" /></Field>}
          <div className="grid grid-cols-2 gap-3"><Field label="Model"><input className="input" value={edit.model ?? ""} onChange={(e) => setEdit({ ...edit, model: e.target.value })} /></Field><Field label="Priority"><input type="number" className="input" value={edit.priority} onChange={(e) => setEdit({ ...edit, priority: e.target.value })} /></Field></div>
          <div className="grid grid-cols-3 gap-3"><Field label="Daily limit"><input type="number" className="input" value={edit.dailyLimit} onChange={(e) => setEdit({ ...edit, dailyLimit: e.target.value })} /></Field><Field label="Monthly limit"><input type="number" className="input" value={edit.monthlyLimit} onChange={(e) => setEdit({ ...edit, monthlyLimit: e.target.value })} /></Field><Field label="Monthly $ limit"><input type="number" className="input" value={edit.monthlyCostLimitUsd} onChange={(e) => setEdit({ ...edit, monthlyCostLimitUsd: e.target.value })} /></Field></div>
          <Toggle checked={edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} label="Enabled" />
          <Toggle checked={edit.isFree} onChange={(v) => setEdit({ ...edit, isFree: v })} label="Free provider (no charges on this key)" />
          {!edit.isFree && <Toggle checked={edit.allowPaid} onChange={(v) => setEdit({ ...edit, allowPaid: v })} label="Allow paid usage (up to the monthly $ limit)" />}
        </div>}
      </Modal>
    </div>
  );
}

function Health() {
  const q = useApi<any>("/api/health/details", { refreshMs: 15_000 });
  if (!q.data) return <Loading />;
  const h = q.data;
  const Row = ({ label, ok, detail }: { label: string; ok: boolean; detail?: string }) => <li className="flex items-center gap-3 py-2"><span className={`size-2.5 rounded-full ${ok ? "bg-emerald-500" : "bg-red-500"}`} /><span className="w-48 font-medium">{label}</span><span className="text-sm text-slate-600">{detail}</span></li>;
  return (
    <Card title="System health">
      <ul className="divide-y divide-slate-100" data-testid="health">
        <Row label="Database (PostgreSQL)" ok={h.db.ok} detail={h.db.ok ? `${h.db.ms} ms` : h.db.error} />
        <Row label="Queue (Redis)" ok={h.redis.ok} detail={h.redis.ok ? `${h.redis.ms} ms` : h.redis.error} />
        <Row label="Background worker" ok={h.worker.alive} detail={h.worker.lastHeartbeat ? `last heartbeat ${h.worker.ageSec}s ago` : "never seen"} />
        <Row label="FFmpeg (Reels)" ok={h.ffmpeg.ok} detail={h.ffmpeg.detail ?? h.ffmpeg.error} />
        <Row label="Media storage" ok={h.disk.ok && (h.disk.detail?.freeGb ?? 0) > 2} detail={h.disk.detail ? `${h.disk.detail.freeGb} GB free of ${h.disk.detail.totalGb} GB` : h.disk.error} />
        <Row label="Meta API" ok={h.meta.mode === "sandbox" || h.meta.appConfigured} detail={`${h.meta.mode} mode · Graph ${h.meta.graphVersion}${h.meta.mode === "live" && !h.meta.appConfigured ? " · app ID/secret missing" : ""}`} />
        <Row label="Public media URL" ok={h.meta.mode === "sandbox" || (h.publicUrlIsHttps && h.publicUrl?.ok)} detail={`${h.publicBaseUrl} · ${h.publicUrl?.ok ? "reachable" : `not reachable from the server${h.publicUrl?.error ? ` (${h.publicUrl.error})` : ""}`}${!h.publicUrlIsHttps ? " · must be HTTPS for Instagram" : ""}`} />
        <Row label="Email (SMTP)" ok={h.email} detail={h.email ? "configured" : "not configured"} />
        <Row label="Publishing queue" ok detail={`${h.jobs.waiting} waiting · ${h.jobs.running} running`} />
        <Row label="API" ok detail={`version ${h.version} · up ${Math.round(h.uptimeSec / 60)} min`} />
      </ul>
    </Card>
  );
}
