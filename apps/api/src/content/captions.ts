import { currentPlace, LOCAL_ONLY_TOPICS, localizeDeep, placeIsOriginal } from "../lib/place.js";
import { toIst } from "../lib/time.js";
import { z } from "zod";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import type { AdmissionCampaign, ContentCategory, PostFormat, SchoolProfile } from "../generated/prisma/client.js";
import { CATEGORY_LABEL, CTA_BANK, TOPICS, type Topic } from "./topics.js";
import { briefForPrompt, getDesignBrief } from "../research/media.js";

export const CopySchema = z.object({
  title: z.string(),
  hook: z.string(),
  captionFacebook: z.string(),
  captionInstagram: z.string(),
  overlayHeadline: z.string(),
  overlaySubtext: z.string(),
  cta: z.string(),
  bullets: z.array(z.string()),
  visualPrompt: z.string(),
  template: z.enum(["photo_headline", "tip_card", "quote", "festival", "admission_poster", "achievement"]),
  attribution: z.string(),
  hashtagIdeas: z.array(z.string()),
  slides: z.array(z.object({ headline: z.string(), body: z.string() })),
  scenes: z.array(z.object({ headline: z.string(), subtext: z.string(), visualPrompt: z.string(), durationSec: z.number() })),
  voiceoverScript: z.string(),
  topicKey: z.string(),
});
export type Copy = z.infer<typeof CopySchema>;

export interface CopyInput {
  category: ContentCategory;
  format: PostFormat;
  language: "en" | "hi" | "hinglish";
  theme?: string | null;
  occasion?: string | null;
  occasionName?: string | null;
  brief?: string | null;
  admissionCampaign?: (AdmissionCampaign & { classes: { className: string; seatsStatus: string }[] }) | null;
  seed: string;
  /** When the post goes out; used to keep seasonal topics in season. */
  scheduledAt?: Date | null;
}

const AUDIENCE = `Audience: parents in Gaya, Bihar (mainly aged 30–40; also 25–45, grandparents, local educators, prospective students).
They want a strong academic foundation, discipline, safety, good teachers and individual attention, English communication and modern learning, confidence, character and practical skills.
They compare facilities, fees, transport, activities and results. Do not assume all parents have the same income, education or aspirations — be respectful and inclusive, never elitist.`;

function systemPrompt(school: SchoolProfile | null, voice: string, dos: string[], donts: string[], insights: string): string {
  return `You are the social media strategist and copywriter for ${school?.name ?? "PM Modern Academy"}, a CBSE-affiliated senior secondary school in ${school?.locality ?? "Ashok Nagar"}, ${school?.city ?? "Gaya"}, Bihar ${school?.pinCode ?? "823001"}.
${AUDIENCE}
Brand voice: ${voice}
${dos.length ? `Always: ${dos.join("; ")}.` : ""}
${donts.length ? `Never: ${donts.join("; ")}.` : ""}
Non-negotiable rules:
- Never state academic results, ranks, toppers, achievements, fees, discounts, scholarships, admission dates or seat availability unless they are given to you below as APPROVED FACTS. If not given, stay general.
- Never promise admission, results or scholarships. No "best school"/"No. 1" claims. Never mention or compare with other schools.
- No political, religious-controversy or divisive content. No testimonials or quotes from parents.
- Images are AI-generated illustrations: never describe them as real students, real events or "glimpses" from the school.
- Captions: strong opening hook on line 1; natural Indian English, Hindi (Devanagari) or Hinglish (Roman script) as requested; concise; at most 2 emojis; one clear CTA; local relevance to Gaya where it fits. Facebook caption can be slightly longer and conversational; Instagram caption is tighter with line breaks. Do NOT put hashtags inside the captions.
- On-image text (overlayHeadline ≤ 8 words, overlaySubtext ≤ 16 words) must be short, correctly spelt and in the post language.
- Every picture must show what its text is saying: a post about science shows a science activity, a post about reading shows reading, never a generic playground or building. The caption, the on-image text, the pictures and the voiceover all tell the same story: hook first, then the pitch.
- visualPrompt (and each scene's visualPrompt) is ONE plain sentence naming the subject, action and setting of a realistic Indian school or family scene, e.g. "students in uniform measuring plant growth in a sunny school garden". Be specific and varied (different places, activities and angles from recent posts); no style words, no text in the image — photographic style, lighting and safety rules are added automatically.
${insights ? `Recent performance learnings (use them):\n${insights}` : ""}`;
}

async function contextBlocks(input: CopyInput) {
  const [school, brand, facts, recent, insight] = await Promise.all([
    prisma.schoolProfile.findFirst(),
    prisma.brandKit.findFirst(),
    prisma.approvedFact.findMany({ where: { active: true }, take: 40 }),
    prisma.contentPost.findMany({ where: { hook: { not: null } }, orderBy: { createdAt: "desc" }, take: 25, select: { hook: true, title: true, aiMeta: true } }),
    prisma.strategyInsight.findFirst({ where: { kind: "summary" }, orderBy: { weekStart: "desc" } }),
  ]);
  return { school, brand, facts, recent, insight };
}

/** Least-recently-used topic in the category. */
async function pickTopic(category: ContentCategory, seed: string, month: number): Promise<Topic> {
  const place = await currentPlace();
  const all = TOPICS[category].filter((t) => placeIsOriginal(place) || !LOCAL_ONLY_TOPICS.has(t.key)).map((t) => localizeDeep(t, place));
  const seasonal = all.filter((t) => !t.months || t.months.includes(month));
  const topics = seasonal.length ? seasonal : all;
  const used = await prisma.contentPost.findMany({ where: { category }, orderBy: { createdAt: "desc" }, take: topics.length * 2, select: { aiMeta: true } });
  const usedKeys = used.map((u) => (u.aiMeta as { topicKey?: string } | null)?.topicKey).filter(Boolean) as string[];
  const unused = topics.filter((t) => !usedKeys.includes(t.key));
  if (unused.length) return unused[hashNum(seed) % unused.length];
  // all used: pick the one used longest ago
  for (let i = usedKeys.length - 1; i >= 0; i--) {
    const t = topics.find((x) => x.key === usedKeys[i]);
    if (t) return t;
  }
  return topics[0];
}

function hashNum(s: string): number {
  let h = 7;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * The Reel brief sent to the text model. A Reel is a tiny story, not a title card: it must
 * stop the scroll, set up why it matters, explain or show something, land a takeaway and end
 * with one clear action. Each scene becomes one shot (footage or photo) with its own on-screen text,
 * and the voiceover is read over the whole thing.
 */
export const REEL_BRIEF = `This is a REEL (vertical video, 25–35 seconds). Write it as a short story with this exact scene order (6–7 scenes):
1. HOOK (2–3 s): a scroll-stopping line a Gaya parent instantly relates to: a surprising fact, a sharp question, or a common worry. Never start with the school's name or "Welcome".
2. CONTEXT (3–4 s): why this matters for their child, in one plain sentence.
3–5. EXPLANATION / SHOW (3–5 s each, 2 or 3 scenes): the concrete steps, moments or reasons, one idea per scene, each building on the previous (e.g. "First…", "Then…", "Finally…"). Use specific, visible actions, not slogans.
6. TAKEAWAY / PITCH (3–4 s): the payoff, and how PM Modern Academy gives the child this (stay general unless facts are approved below).
7. CTA (3–4 s): one clear action (visit, call, WhatsApp, comment, save or share), naming the school.
For every scene give: headline = the on-screen text (≤ 8 words, readable in 2 seconds), subtext (≤ 12 words, may be empty), durationSec, and visualPrompt = a concrete filmable shot for stock-footage search, e.g. "Indian school children in uniform lining up for morning assembly, wide shot". Each scene needs a DIFFERENT shot that matches its line; no scene shows text, logos or posters.
voiceoverScript: 65–85 words in the post language, written to be spoken naturally over the scenes in the same order (hook first, then context, explanation, pitch, CTA last), each sentence about what is on screen at that moment, short sentences, warm and conversational; it may say more than the on-screen text but must not contradict it or add unapproved facts.
captionFacebook/captionInstagram repeat the hook as the first line. slides = [].`;

export async function generateCopy(input: CopyInput): Promise<Copy & { provider: string; model: string; costUsd: number }> {
  const ctx = await contextBlocks(input);
  const topic = await pickTopic(input.category, input.seed, toIst(input.scheduledAt ?? new Date()).month);
  const camp = input.admissionCampaign && input.admissionCampaign.approved ? input.admissionCampaign : null;
  const approvedFacts = [
    ...ctx.facts.map((f) => `- [${f.category}] ${f.title}: ${f.statement}`),
    ...(camp
      ? [
          `- [admission campaign] ${camp.name}, academic year ${camp.academicYear}, classes: ${camp.classes.map((c) => `${c.className} (${c.seatsStatus})`).join(", ") || "as per school office"}`,
          camp.registrationOpens ? `- Registration opens: ${camp.registrationOpens.toISOString().slice(0, 10)}` : "",
          camp.registrationCloses ? `- Registration closes: ${camp.registrationCloses.toISOString().slice(0, 10)}` : "",
          camp.feeInfoApproved ? `- Approved fee wording (use exactly or not at all): "${camp.feeInfoApproved}"` : "- Fees: NOT approved — never mention fees",
          camp.discountApproved ? `- Approved offer wording: "${camp.discountApproved}"` : "",
          camp.scholarshipApproved ? `- Approved scholarship wording: "${camp.scholarshipApproved}"` : "",
          camp.ctaText ? `- CTA: ${camp.ctaText}` : "",
        ]
      : []),
  ].filter(Boolean);
  const school = ctx.school;
  const schoolFacts = school
    ? `School facts (approved profile): classes ${school.classesOffered ?? "Nursery to XII"}; facilities: ${school.facilities.join(", ") || "not listed"}; strengths: ${school.usps.join(", ") || "not listed"}; contact phone ${school.phone ?? "not set"}.`
    : "";
  const formatNeeds =
    input.format === "CAROUSEL" ? "This is a CAROUSEL: give 4–6 slides that tell one story (headline ≤ 7 words, body ≤ 25 words each). Slide 1 = the HOOK (a sharp question, surprising fact or common parent worry). Middle slides = one clear point each that builds on the last. Last slide = the PITCH: how PM Modern Academy helps with exactly this, plus the CTA. visualPrompt = a shot of exactly what slide 1 is about. scenes = []." :
    input.format === "REEL" ? REEL_BRIEF :
    input.format === "STORY" ? "This is a STORY (9:16): overlayHeadline = the HOOK, overlaySubtext = the PITCH (what PM Modern Academy offers on this topic), a single CTA. visualPrompt = a shot of exactly what the hook is about. slides = [], scenes = []." :
    "This is a single IMAGE post: overlayHeadline = the HOOK (a question or line a Gaya parent stops for), overlaySubtext = the PITCH (the benefit PM Modern Academy gives on this topic), cta = one clear action. visualPrompt = a shot of exactly what the headline is about. slides = [], scenes = [].";
  const prompt = `Create one ${input.format} post.
Category: ${input.category} (${CATEGORY_LABEL[input.category]}).
Language: ${input.language === "hi" ? "Hindi in Devanagari" : input.language === "hinglish" ? "Hinglish (Hindi–English mix in Roman script)" : "Indian English"}.
${input.occasionName ? `Occasion: ${input.occasionName} (${input.theme ?? ""}). Use the festival template; keep it warm and inclusive.` : input.theme ? `Theme: ${input.theme}` : ""}
${input.brief ? `Admin brief: ${input.brief}` : ""}
Topic seed (you may take a fresh angle): ${topic.title} — ${topic.hook}
${schoolFacts}
APPROVED FACTS (only these may be stated):\n${approvedFacts.length ? approvedFacts.join("\n") : "- none"}
${formatNeeds}
Recent hooks to AVOID repeating:\n${ctx.recent.map((r) => `- ${r.hook}`).join("\n") || "- none"}
Suggested CTAs: ${CTA_BANK.join(" | ")}.
${briefForPrompt(await getDesignBrief().catch(() => null))}
Set topicKey to "${topic.key}" if you used the seed, otherwise a short kebab-case key. attribution = "" unless the template is quote. hashtagIdeas: 0–3 specific tags without '#'.`;

  const res = await ai.text<Copy>({
    purpose: `caption:${input.category}:${input.format}`,
    system: systemPrompt(school, ctx.brand?.voiceTone ?? "Warm and trustworthy", ctx.brand?.doList ?? [], ctx.brand?.dontList ?? [], (ctx.insight?.findings as { text?: string } | null)?.text ?? ""),
    prompt,
    schema: CopySchema,
    maxTokens: 6000,
    effort: "medium",
    templateFallback: () => templateCopy(input, topic, school),
  });
  return { ...(res.json as Copy), provider: res.provider, model: res.model, costUsd: res.costUsd ?? 0 };
}

/** Deterministic copy used when no AI text provider is available. */
export function templateCopy(input: CopyInput, topic: Topic, school: SchoolProfile | null): Copy {
  const name = school?.name ?? "PM Modern Academy";
  const city = school?.city ?? "Gaya";
  const cta = input.category === "ADMISSIONS" ? "Schedule a school visit" : CTA_BANK[hashNum(input.seed) % CTA_BANK.length];
  const contact = school?.phone ? `📞 ${school.phone}` : "Contact the school office";
  let headline = topic.headline, hook = topic.hook, body = topic.body;
  if (input.language === "hi" && topic.hi) ({ headline, hook, body } = topic.hi);
  if (input.language === "hinglish") {
    hook = `Parents, ek sawaal: ${topic.hook}`;
    body = `${topic.body} Aap bhi try kijiye aur humein comments mein batayein!`;
  }
  let template: Copy["template"] = topic.template;
  let overlaySubtext = topic.subtext;
  if (input.occasionName) {
    template = "festival";
    headline = input.language === "hi" ? `${input.occasionName} की हार्दिक शुभकामनाएँ` : `Happy ${input.occasionName}`;
    hook = input.language === "hi" ? `${input.occasionName} की हार्दिक शुभकामनाएँ!` : `Warm wishes on ${input.occasionName} from all of us at ${name}.`;
    body = input.language === "hi" ? `${name} परिवार की ओर से आप सभी को ढेरों शुभकामनाएँ।` : `May this day bring joy and togetherness to every family in ${city}. ${input.theme ? `(${input.theme})` : ""}`.trim();
    overlaySubtext = input.language === "hi" ? `${name} परिवार की ओर से` : `With warm wishes from the ${name} family`;
  }
  const camp = input.admissionCampaign?.approved ? input.admissionCampaign : null;
  if (input.category === "ADMISSIONS" && camp) {
    template = "admission_poster";
    headline = "A strong CBSE foundation for your child";
    overlaySubtext = camp.ctaText ?? "Enquire at the school office";
    hook = `Admissions for ${camp.academicYear} at ${name}, ${city}.`;
    body = `Classes: ${camp.classes.map((c) => c.className).join(", ") || "as per school office"}. Visit our campus, meet our teachers and ask us anything.`;
  }
  // Don't repeat the contact line when the CTA already says the same thing.
  const contactTail = contact.toLowerCase().includes(cta.toLowerCase()) || cta.toLowerCase().includes(contact.toLowerCase()) ? "" : ` ${contact}`;
  const fb = `${hook}\n\n${body}\n\n👉 ${cta} — ${name}, ${school?.locality ?? "Ashok Nagar"}, ${city}.${contactTail}`;
  const ig = `${hook}\n\n${body}\n\n👉 ${cta}. Link in bio.`;
  const slides = input.format === "CAROUSEL"
    ? [{ headline, body: topic.subtext }, ...(topic.bullets ?? ["Start small", "Stay consistent", "Celebrate progress"]).map((b) => ({ headline: b, body: topic.body.split(". ")[0] + "." })), { headline: "Want to know more?", body: `${cta}. ${name}, ${city}.` }]
    : [];
  const scenes = input.format === "REEL" ? reelStory(input, topic, { hook, headline, body, cta, name }) : [];
  const voiceoverScript = input.format === "REEL" ? reelVoiceover(scenes, body, cta, name, input.language) : "";
  return {
    title: input.occasionName ? `${input.occasionName} greeting` : topic.title,
    hook, captionFacebook: fb, captionInstagram: ig,
    overlayHeadline: headline, overlaySubtext, cta, bullets: topic.bullets ?? [],
    visualPrompt: topic.visual || "Bright modern Indian school classroom with students in uniform",
    template, attribution: topic.attribution ?? "", hashtagIdeas: [],
    slides, scenes, voiceoverScript, topicKey: topic.key,
  };
}

type Scene = Copy["scenes"][number];

/**
 * Template Reel (no AI text available): still follows hook → context → steps → takeaway → CTA,
 * built from the topic's hook, body sentences and bullets, with a different shot per scene.
 */
export function reelStory(input: CopyInput, topic: Topic, t: { hook: string; headline: string; body: string; cta: string; name: string }): Scene[] {
  const sentences = t.body.split(/(?<=[.!?।])\s+/).map((x) => x.trim()).filter(Boolean);
  const short = (x: string, n = 8) => { const w = x.replace(/[.!?।]+$/, "").split(/\s+/); return w.length > n ? w.slice(0, n).join(" ") + "…" : w.join(" "); };
  const shots = reelShots(topic.visual);
  const steps = (topic.bullets?.length ? topic.bullets : sentences.slice(1, 4)).slice(0, 3);
  const ord = input.language === "hi" ? ["पहला", "दूसरा", "तीसरा"] : ["First", "Then", "And"];
  const out: Scene[] = [
    { headline: short(t.hook, 9), subtext: "", visualPrompt: shots[0], durationSec: 3 },
    { headline: short(t.headline), subtext: short(sentences[0] ?? topic.subtext ?? "", 12), visualPrompt: shots[1], durationSec: 4 },
    ...steps.map((b, i) => ({ headline: short(b), subtext: steps.length > 1 ? ord[i] ?? "" : "", visualPrompt: shots[2 + i] ?? shots[1], durationSec: 3.5 })),
    { headline: short(topic.subtext || t.headline), subtext: input.language === "hi" ? "छोटी आदतें, बड़ा फ़र्क" : "Small habits, big difference", visualPrompt: shots[5], durationSec: 3.5 },
    { headline: short(t.cta), subtext: t.name, visualPrompt: shots[6], durationSec: 4 },
  ];
  return out;
}

/** Different filmable shots around one topic visual so consecutive scenes don't repeat the same clip. */
function reelShots(visual: string): string[] {
  const v = visual || "Indian school students in uniform on a bright campus";
  return [
    `${v}, close-up`,
    `${v}, wide shot`,
    `Indian students in school uniform working together in a classroom`,
    `Indian teacher helping a student at a desk`,
    `Indian children smiling while learning, medium shot`,
    `Indian parent and child talking happily at home`,
    `Indian school campus entrance with students arriving in the morning`,
  ];
}

/** Voiceover for the template Reel: the hook, the topic's explanation and the CTA, in scene order. */
export function reelVoiceover(scenes: Scene[], body: string, cta: string, name: string, language = "en"): string {
  const hook = scenes[0]?.headline.replace(/…$/, "") ?? "";
  const end = /[.!?।]$/.test(hook) ? "" : hook.includes("?") ? "" : "?";
  const close = language === "hi" ? `${name} — ${cta.replace(/[.!]*$/, "")}।` : `${cta.replace(/[.!]*$/, "")} at ${name}.`;
  return `${hook}${end} ${body} ${close}`.replace(/\s+/g, " ").trim();
}
