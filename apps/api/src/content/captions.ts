import { toIst } from "../lib/time.js";
import { z } from "zod";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import type { AdmissionCampaign, ContentCategory, PostFormat, SchoolProfile } from "../generated/prisma/client.js";
import { CATEGORY_LABEL, CTA_BANK, TOPICS, type Topic } from "./topics.js";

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
- visualPrompt (and each scene's visualPrompt) is ONE plain sentence naming the subject, action and setting of a realistic Indian school or family scene, e.g. "students in uniform measuring plant growth in a sunny school garden". Be specific and varied (different places, activities and angles from recent posts); no style words, no text in the image — photographic style, lighting and safety rules are added automatically.
${insights ? `Recent performance learnings (use them):\n${insights}` : ""}`;
}

async function contextBlocks(input: CopyInput) {
  const [school, brand, facts, recent, insight] = await Promise.all([
    prisma.schoolProfile.findUnique({ where: { id: "school" } }),
    prisma.brandKit.findUnique({ where: { id: "brand" } }),
    prisma.approvedFact.findMany({ where: { active: true }, take: 40 }),
    prisma.contentPost.findMany({ where: { hook: { not: null } }, orderBy: { createdAt: "desc" }, take: 25, select: { hook: true, title: true, aiMeta: true } }),
    prisma.strategyInsight.findFirst({ where: { kind: "summary" }, orderBy: { weekStart: "desc" } }),
  ]);
  return { school, brand, facts, recent, insight };
}

/** Least-recently-used topic in the category. */
async function pickTopic(category: ContentCategory, seed: string, month: number): Promise<Topic> {
  const seasonal = TOPICS[category].filter((t) => !t.months || t.months.includes(month));
  const topics = seasonal.length ? seasonal : TOPICS[category];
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
    input.format === "CAROUSEL" ? "This is a CAROUSEL: give 4–6 slides (headline ≤ 7 words, body ≤ 25 words each). scenes = []." :
    input.format === "REEL" ? "This is a REEL (15–25 s): give 4–5 scenes (headline ≤ 7 words, subtext ≤ 12 words, visualPrompt, durationSec 3–5) and a voiceoverScript (≤ 55 words) in the post language. slides = []." :
    input.format === "STORY" ? "This is a STORY (9:16): short overlay text, a single CTA. slides = [], scenes = []." :
    "This is a single IMAGE post. slides = [], scenes = [].";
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
  const scenes = input.format === "REEL"
    ? [
        { headline: hook.split(/[?.!]/)[0].slice(0, 60), subtext: "", visualPrompt: topic.visual, durationSec: 4 },
        { headline, subtext: topic.subtext, visualPrompt: topic.visual, durationSec: 4 },
        ...(topic.bullets ?? []).slice(0, 2).map((b) => ({ headline: b, subtext: "", visualPrompt: topic.visual, durationSec: 3.5 })),
        { headline: cta, subtext: name, visualPrompt: topic.visual, durationSec: 4 },
      ]
    : [];
  return {
    title: input.occasionName ? `${input.occasionName} greeting` : topic.title,
    hook, captionFacebook: fb, captionInstagram: ig,
    overlayHeadline: headline, overlaySubtext, cta, bullets: topic.bullets ?? [],
    visualPrompt: topic.visual || "Bright modern Indian school classroom with students in uniform",
    template, attribution: topic.attribution ?? "", hashtagIdeas: [],
    slides, scenes, voiceoverScript: "", topicKey: topic.key,
  };
}
