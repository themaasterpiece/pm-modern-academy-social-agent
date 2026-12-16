import { z } from "zod";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import { logger } from "../lib/logger.js";
import type { ContentPost, MediaAsset } from "../generated/prisma/client.js";

export interface SafetyIssue {
  rule: string;
  severity: "block" | "flag";
  message: string;
  excerpt?: string;
}
export interface SafetyResult {
  status: "passed" | "flagged" | "blocked";
  issues: SafetyIssue[];
  checkedAt: string;
  reviewer: string[];
}

const RULES: { rule: string; severity: "block" | "flag"; re: RegExp; message: string; unlessApproved?: "fee" | "discount" | "scholarship" | "result" | "testimonial" | "date" }[] = [
  { rule: "fees", severity: "block", re: /(₹\s?\d|\brs\.?\s?\d|\binr\s?\d|\d[\d,]*\s?(\/-|rupees?\b|रुपये)|\b\d[\d,]*\s?(per month|\/month|a month|per year|per annum)\b|\bmonthly charges? (of|is|are)\b|\bfees? (of|is|are|starts?|starting|only|just|from)\s+(₹|rs|inr|\d)|(फीस|शुल्क)\s*(₹|\d))/i, message: "Mentions fee amounts or prices. Only approved fee wording from an approved admission campaign may be published.", unlessApproved: "fee" },
  { rule: "discount", severity: "block", re: /(\bdiscount\b|\b\d{1,2}\s?% off\b|\bfree admission\b|\bno admission fee\b|\bछूट\b|\bconcession\b|\bwaiver\b)/i, message: "Mentions discounts/waivers. Only approved offers may be published.", unlessApproved: "discount" },
  { rule: "scholarship", severity: "block", re: /(\bscholarships?\b|\bछात्रवृत्ति\b)/i, message: "Mentions scholarships. Only approved scholarship wording may be published.", unlessApproved: "scholarship" },
  { rule: "guarantee", severity: "block", re: /(\bguarantee[ds]?\b|\bassured (admission|seat|results?|selection)\b|\b100%\s*(result|pass|selection|success)\b|\bconfirmed seats?\b|\bगारंटी\b)/i, message: "Makes a guarantee or promise the school has not authorised." },
  { rule: "results_claim", severity: "block", re: /(\btoppers?\b|\b(board|cbse)\s+results?\b|\bscored\s+\d|\b\d{2,3}(\.\d+)?\s?%\s*(marks|result|in (class|board))|\bdistinctions?\b|\bpass percentage\b|\brank(ed)?\s*(1|one|first)\b|\bstate rank\b|\bdistrict topper\b)/i, message: "Makes an academic results claim. Only verified results from the Approved Facts library may be published.", unlessApproved: "result" },
  { rule: "superlative", severity: "flag", re: /(\bbest school\b|\bno\.?\s?1\b|\bnumber one\b|\btop school\b|\bbest cbse\b|\bonly school\b|\bसबसे अच्छा स्कूल\b|\bनंबर 1\b)/i, message: "Unverifiable superlative claim (e.g. 'best school'). Rephrase or approve." },
  { rule: "comparison", severity: "block", re: /(\bbetter than (other|any|all)\b|\bunlike other schools\b|\bother schools (don't|do not|fail)\b|\bcompared to (other|nearby) schools\b)/i, message: "Compares the school with competitors. Competitor comparisons are not allowed." },
  { rule: "political", severity: "block", re: /(\belections?\b|\bvote for (bjp|congress|rjd|jdu|aap)\b|\bpolling booth\b|\bbjp\b|\bcongress\b|\brjd\b|\bjd\(?u\)?\b|\bjan suraaj\b|\bmla\b|\bminister\b|\bchief minister\b|\bprime minister\b|\bmodi\b|\bnitish\b|\btejashwi\b|\bpolitic|\bचुनाव\b|\bपार्टी\b)/i, message: "Political content is not allowed." },
  { rule: "political", severity: "block", re: /\bAAP\b|\bAam Aadmi\b/, message: "Political content is not allowed." },
  { rule: "controversial", severity: "block", re: /(\bcaste\b|\breservation (policy|row)\b|\bcommunal\b|\briots?\b|\bprotests?\b|\bstrike\b|\bmandir[- ]masjid\b|\bconversion\b|\bजाति\b|\bदंगा\b)/i, message: "Controversial or sensitive social topic." },
  { rule: "testimonial", severity: "block", re: /(\btestimonials?\b|\bsays a parent\b|\b(a |one )?parent (says|shared|wrote)\b|\breview(s)? from parents\b|\b“[^”]{10,}”\s*[-—–]\s*(mrs?\.?|parent|father|mother))/i, message: "Contains a testimonial. Only approved testimonials may be used.", unlessApproved: "testimonial" },
  { rule: "student_pii", severity: "block", re: /(\broll\s?(no|number)\.?\s*[:#-]?\s*\d|\baadhaa?r\b|\bdate of birth\b|\bdob\b|\badmission\s?(no|number)\.?\s*[:#-]?\s*\d|\bresidence of\b)/i, message: "May contain student personal information." },
  { rule: "admission_date", severity: "flag", re: /(\blast date\b|\bdeadline\b|\bregistration (closes|ends|opens) on\b|\bentrance test on\b|\b(on|by|before|till|until)\s+\d{1,2}(st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i, message: "Mentions an admission date. Dates must match the approved admission campaign.", unlessApproved: "date" },
  { rule: "ad_spend", severity: "block", re: /(\bboost(ed)? post\b|\bsponsored\b|\bpaid partnership\b)/i, message: "Advertising/sponsorship content is not created autonomously." },
];

const REAL_EVENT_PHRASES = /(\bglimpses?\b|\bcaptured\b|\btoday at (our|the) (school|campus)\b|\bour students (at|during|celebrat)|\bhighlights from\b|\bphotos from\b|\bmoments from\b|\bझलकियाँ\b)/i;
const PHONE_RE = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g;

function texts(post: Pick<ContentPost, "captionFacebook" | "captionInstagram" | "overlayHeadline" | "overlaySubtext" | "cta" | "hook" | "title">): string {
  return [post.captionFacebook, post.captionInstagram, post.overlayHeadline, post.overlaySubtext, post.cta, post.hook].filter(Boolean).join("\n");
}

/**
 * The same text for the AI reviewer, with each part labelled. The Facebook and Instagram captions are two versions
 * of one message and the picture text repeats the hook on purpose, so the reviewer must not call that repetition.
 */
function labelledTexts(post: Pick<ContentPost, "captionFacebook" | "captionInstagram" | "overlayHeadline" | "overlaySubtext" | "cta" | "hook" | "title">): string {
  const parts: [string, string | null | undefined][] = [["Facebook caption", post.captionFacebook], ["Instagram caption (separate version of the same message)", post.captionInstagram], ["Text on the picture (headline)", post.overlayHeadline], ["Text on the picture (subtext)", post.overlaySubtext], ["Call to action button text", post.cta], ["Hook (first line idea)", post.hook]];
  return parts.filter(([, v]) => v).map(([k, v]) => `[${k}]\n${v}`).join("\n\n");
}

function norm(s: string) {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

export async function checkPost(
  post: ContentPost,
  media: Pick<MediaAsset, "origin" | "containsIdentifiableStudents" | "consentDocumented" | "approvedForUse">[],
  opts: { llm?: boolean } = {},
): Promise<SafetyResult> {
  const issues: SafetyIssue[] = [];
  const all = texts(post);
  const lower = norm(all);

  const [campaign, facts, competitors, school] = await Promise.all([
    post.admissionCampaignId ? prisma.admissionCampaign.findUnique({ where: { id: post.admissionCampaignId } }) : null,
    prisma.approvedFact.findMany({ where: { active: true } }),
    prisma.competitor.findMany({ select: { name: true } }),
    prisma.schoolProfile.findUnique({ where: { id: "school" } }),
  ]);
  const approvedCampaign = campaign && campaign.approved && campaign.active ? campaign : null;
  const factText = (cat: string) => facts.filter((f) => f.category === cat).map((f) => norm(f.statement));
  const approvedContains = (cat: "fee" | "discount" | "scholarship" | "result" | "testimonial" | "date"): boolean => {
    switch (cat) {
      case "fee": return !!approvedCampaign?.feeInfoApproved && lower.includes(norm(approvedCampaign.feeInfoApproved)) || factText("fee").some((f) => lower.includes(f));
      case "discount": return !!approvedCampaign?.discountApproved && lower.includes(norm(approvedCampaign.discountApproved));
      case "scholarship": return !!approvedCampaign?.scholarshipApproved && lower.includes(norm(approvedCampaign.scholarshipApproved));
      case "result": return [...factText("result"), ...factText("achievement")].some((f) => lower.includes(f));
      case "testimonial": return factText("testimonial").some((f) => lower.includes(f));
      case "date": return !!approvedCampaign && !!(approvedCampaign.registrationOpens || approvedCampaign.registrationCloses || approvedCampaign.testDate);
    }
  };

  for (const r of RULES) {
    const m = all.match(r.re);
    if (!m) continue;
    if (r.unlessApproved && approvedContains(r.unlessApproved)) continue;
    issues.push({ rule: r.rule, severity: r.severity, message: r.message, excerpt: m[0] });
  }

  for (const c of competitors) {
    if (c.name.length > 4 && lower.includes(norm(c.name))) {
      issues.push({ rule: "competitor_name", severity: "block", message: `Mentions competitor "${c.name}". Competitors are never named in posts.`, excerpt: c.name });
    }
  }

  const schoolPhones = [school?.phone, school?.whatsapp].filter(Boolean).map((p) => p!.replace(/\D/g, "").slice(-10));
  for (const m of all.matchAll(PHONE_RE)) {
    const digits = m[0].replace(/\D/g, "").slice(-10);
    if (!schoolPhones.includes(digits)) {
      issues.push({ rule: "unknown_phone", severity: "block", message: "Contains a phone number that is not the school's official number.", excerpt: m[0] });
    }
  }

  if (post.category === "ADMISSIONS" && /admissions? (open|ongoing|started|begin)/i.test(all) && !approvedCampaign && !(await prisma.admissionCampaign.count({ where: { approved: true, active: true } }))) {
    issues.push({ rule: "admission_unapproved", severity: "block", message: "Announces admissions without an approved admission campaign." });
  }

  const hasAi = media.some((m) => m.origin === "AI_GENERATED");
  if (hasAi && REAL_EVENT_PHRASES.test(all)) {
    issues.push({ rule: "ai_as_real", severity: "block", message: "Caption presents AI-generated imagery as a real school event or real students.", excerpt: all.match(REAL_EVENT_PHRASES)?.[0] });
  }
  for (const m of media) {
    if (!m.approvedForUse || (m.containsIdentifiableStudents && !m.consentDocumented)) {
      issues.push({ rule: "consent", severity: "block", message: "Uses a photo of identifiable students without documented consent." });
    }
  }

  const emojiCount = (all.match(/\p{Extended_Pictographic}/gu) ?? []).length;
  if (emojiCount > 6) issues.push({ rule: "emoji", severity: "flag", message: `Too many emojis (${emojiCount}).` });

  const reviewer = ["rules-v1"];
  if (opts.llm && !issues.some((i) => i.severity === "block")) {
    try {
      const live = approvedCampaign ?? (await prisma.admissionCampaign.findFirst({ where: { approved: true, active: true }, include: { classes: true }, orderBy: { createdAt: "desc" } }));
      const llm = await llmReview(labelledTexts(post), post.category, live ? approvedContext(live, school) : "");
      if (llm) {
        reviewer.push(llm.provider);
        for (const i of llm.issues) {
          // Liberal review: repetition, length, style and normal calls to action are never a reason to stop a post.
          if (STYLE_ONLY.test(`${i.rule} ${i.message}`)) continue;
          // The rule engine above is the hard policy. AI remarks are advice only: they can flag, never block.
          issues.push({ rule: `ai:${i.rule}`, severity: "flag", message: i.message, excerpt: i.excerpt });
        }
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, "LLM safety review unavailable; rule-based result used");
    }
  }

  const status = issues.some((i) => i.severity === "block") ? "blocked" : issues.length ? "flagged" : "passed";
  return { status, issues, checkedAt: new Date().toISOString(), reviewer };
}

const STYLE_ONLY = /(push|urgen|call to action|calls to action|enquir|repet|repeat|duplicat|redundan|identical|similar|same (phrase|sentence|message|wording|text)|spammy|verbose|wordy|lengthy|too long|length|style|phrasing|readab|formatting|punctuation|capitali[sz])/i;

const ReviewSchema = z.object({
  issues: z.array(z.object({ rule: z.string(), severity: z.enum(["block", "flag"]), message: z.string(), excerpt: z.string() })),
});

function approvedContext(c: { name: string; academicYear: string; registrationOpens: Date | null; registrationCloses: Date | null; testDate: Date | null; classes?: { className: string }[] }, school: { phone: string | null; whatsapp: string | null } | null): string {
  const d = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : null);
  return [
    `Approved admission campaign "${c.name}" for academic year ${c.academicYear}: the school HAS approved announcing that admissions for ${c.academicYear} are open.`,
    c.classes?.length ? `Approved classes: ${c.classes.map((k) => k.className).join(", ")}.` : "",
    c.registrationOpens || c.registrationCloses ? `Approved registration window: ${d(c.registrationOpens) ?? "?"} to ${d(c.registrationCloses) ?? "?"}.` : "",
    c.testDate ? `Approved test date: ${d(c.testDate)}.` : "",
    school?.phone || school?.whatsapp ? `Approved contact numbers: ${[school.phone, school.whatsapp].filter(Boolean).join(", ")}.` : "",
  ].filter(Boolean).join(" ");
}

async function llmReview(text: string, category: string, approved = "") {
  // No template fallback: if no AI provider is configured, the rule engine result stands.
  const res = await ai.text({
    purpose: "safety_review",
    effort: "low",
    maxTokens: 2000,
    schema: ReviewSchema,
    system:
      "You are the brand-safety reviewer for a CBSE school's social media in Gaya, Bihar. Flag only real problems. Policy: no unverified academic result claims, no fees/dates/discounts/scholarships unless clearly generic, no promises of admission, no political/religious-controversy content, no competitor comparisons or names, no testimonials, no student personal data, no presenting AI images as real events, no fear-mongering or shaming parents, no medical claims. Use severity 'block' for policy violations. Use 'flag' only for something a parent would find wrong or offensive, or Hindi that does not make sense. Be liberal: do NOT flag repetition, the Facebook and Instagram captions saying the same thing (they are two versions of one message), the picture text repeating the caption, the school name or call to action appearing more than once, marketing tone, length, or style. Generic words like 'fees' or 'admissions' without amounts or dates are fine. When in doubt, return no issue.",
    prompt: `Category: ${category}\n${approved ? `\nApproved facts (mentioning these is allowed, do not flag them):\n${approved}\n` : ""}\nPost text:\n"""\n${text}\n"""\n\nReturn the list of issues (empty if none).`,
  });
  return res.json ? { provider: res.provider, issues: res.json.issues } : null;
}
