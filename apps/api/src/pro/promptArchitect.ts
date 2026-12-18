import { z } from "zod";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import { briefForPrompt, getDesignBrief } from "../research/media.js";
import { FORMAT_INFO, isReel, type ProFormat } from "./config.js";

/**
 * Prompt architect: turns a one-line idea + Brand Kit into a full production spec. Image and video models never get
 * a short prompt: every scene carries subject, action, setting, camera framing, lens, lighting, motion and negatives.
 */

export const SceneSchema = z.object({
  visual_prompt: z.string(),
  camera: z.string(),
  lighting: z.string(),
  motion: z.string(),
  narration_text: z.string(),
  duration_sec: z.number(),
  slide_headline: z.string(),
  slide_subtext: z.string(),
});

export const ProductionSpecSchema = z.object({
  title: z.string(),
  character_style_bible: z.string(),
  scenes: z.array(SceneSchema),
  voiceover_script: z.string(),
  hook_line: z.string(),
  instagram_caption: z.string(),
  facebook_caption: z.string(),
  instagram_hashtags: z.array(z.string()),
  facebook_hashtags: z.array(z.string()),
  first_comment: z.string(),
  alt_text: z.string(),
});
export type ProductionSpec = z.infer<typeof ProductionSpecSchema> & { negative_prompt: string; format: ProFormat };

export const NEGATIVE = "no garbled text, no letters or words, no watermarks, no logos, no extra limbs or fingers, no distorted faces, no blurry subjects, no child faces in sharp close-up";

const SCENES: Record<ProFormat, { min: number; max: number; sec: number }> = {
  avatar_reel: { min: 1, max: 1, sec: 20 },
  cinematic_reel: { min: 3, max: 3, sec: 5 },
  animated_reel: { min: 3, max: 3, sec: 5 },
  photo_carousel_reel: { min: 5, max: 6, sec: 3.5 },
  carousel: { min: 4, max: 6, sec: 0 },
  photo_post: { min: 1, max: 1, sec: 0 },
};

const FORMAT_RULES: Record<ProFormat, string> = {
  avatar_reel: "ONE scene: the presenter speaks to camera for 15–25 seconds. visual_prompt describes the presenter's framing (medium close-up, eye level), background (bright Indian school corridor or classroom, softly blurred) and gestures. narration_text = the whole spoken script (45–65 words), hook in the first sentence.",
  cinematic_reel: "EXACTLY 3 scenes of 5 seconds each: (1) hook shot that stops the scroll, (2) the benefit in action, (3) emotional payoff that leads to the CTA. Photorealistic, cinematic. Each narration_text 10–14 words so it fits 5 seconds.",
  animated_reel: "EXACTLY 3 scenes of 5 seconds each telling a tiny story (problem → help → happy result). Stylized 2D/3D animation, friendly characters. Write character_style_bible: ONE paragraph fixing the art style, palette (use the brand colours), each character's age, clothes, hair and proportions, so every scene looks identical in style. Each narration_text 10–14 words.",
  photo_carousel_reel: "5–6 scenes of 3–4 seconds: still photos animated with slow pan/zoom. Realistic photos. Each narration_text 7–10 words; slide_headline (≤6 words) is shown as a subtitle-style title.",
  carousel: "4–6 slides (scenes) for a swipeable 4:5 post: slide 1 = hook, middle slides = one clear point each, last slide = CTA. slide_headline ≤ 7 words, slide_subtext ≤ 18 words. narration_text = \"\" and duration_sec = 0.",
  photo_post: "ONE scene: one high-impact 4:5 picture. slide_headline ≤ 7 words (the hook), slide_subtext ≤ 16 words (the pitch). narration_text = \"\" and duration_sec = 0.",
};

export interface ArchitectInput {
  idea: string;
  format: ProFormat;
  tone?: string;
  language?: "en" | "hi" | "hinglish";
  channels: ("FACEBOOK" | "INSTAGRAM")[];
}

export async function brandBlock() {
  const [brand, school, facts] = await Promise.all([
    prisma.brandKit.findFirst(), prisma.schoolProfile.findFirst(), prisma.approvedFact.findMany({ where: { active: true }, take: 30 }),
  ]);
  return {
    school, brand,
    text: `Brand: ${school?.name ?? "the school"}, ${school?.locality ?? ""} ${school?.city ?? ""}, ${school?.state ?? "Bihar"}.
Tagline: ${brand?.tagline ?? "-"}. Brand voice: ${brand?.voiceTone ?? "warm, trustworthy"}.
Colours: primary ${brand?.primaryColor ?? "#0B3D91"}, secondary ${brand?.secondaryColor ?? "#F2A900"}, accent ${brand?.accentColor ?? "#C8102E"}. Fonts: ${brand?.headingFont ?? "Noto Sans"} / ${brand?.bodyFont ?? "Noto Sans"}.
Audience: parents in and around ${school?.city ?? "Gaya"} (mostly 25–45), grandparents, prospective students.
Contact: WhatsApp ${school?.whatsapp ?? "-"}, phone ${school?.phone ?? "-"}${school?.website ? `, ${school.website}` : ""}.
APPROVED FACTS (only these may be stated as facts):\n${facts.map((f) => `- ${f.statement}`).join("\n") || "- none"}`,
  };
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const tag = (h: string) => `#${h.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "")}`;

/** Enforces the rules the model may have missed: complete prompts, scene counts, caption limits, hashtag counts. */
export function finaliseSpec(raw: z.infer<typeof ProductionSpecSchema>, format: ProFormat): ProductionSpec {
  const rule = SCENES[format];
  const scenes = raw.scenes.slice(0, rule.max);
  while (scenes.length < rule.min && scenes.length) scenes.push({ ...scenes[scenes.length - 1] });
  const bible = format === "animated_reel" ? clean(raw.character_style_bible) : "";
  const style = format === "animated_reel" ? "stylized animation, consistent character design" : format === "avatar_reel" ? "natural documentary portrait" : "photorealistic, cinematic colour grade, shot on a full-frame camera";
  const fixed = scenes.map((s) => {
    const parts = [
      bible && `${bible}.`,
      clean(s.visual_prompt),
      s.camera && `Camera: ${clean(s.camera)}.`,
      s.lighting && `Lighting: ${clean(s.lighting)}.`,
      isReel(format) && s.motion ? `Motion: ${clean(s.motion)}.` : "",
      `Style: ${style}; Indian setting and people, real proportions.`,
      `Avoid: ${NEGATIVE}.`,
    ].filter(Boolean);
    return {
      ...s,
      visual_prompt: parts.join(" "),
      duration_sec: rule.sec ? (format === "avatar_reel" ? Math.min(30, Math.max(12, s.duration_sec || rule.sec)) : rule.sec) : 0,
      slide_headline: clean(s.slide_headline).split(" ").slice(0, 8).join(" "),
      slide_subtext: clean(s.slide_subtext).split(" ").slice(0, 20).join(" "),
      narration_text: isReel(format) ? clean(s.narration_text) : "",
    };
  });
  const igTags = [...new Set(raw.instagram_hashtags.map(tag).filter((t) => t.length > 2))].slice(0, 12);
  const fbTags = [...new Set(raw.facebook_hashtags.map(tag).filter((t) => t.length > 2))].slice(0, 5);
  const hook = clean(raw.hook_line).slice(0, 125);
  const withHook = (body: string) => (body.trim().startsWith(hook.slice(0, 30)) ? body.trim() : `${hook}\n\n${body.trim()}`);
  // Hashtags are kept separate (added at publishing time); the caption plus tags stays within Instagram's 2,200.
  const stripTags = (t: string) => t.replace(/(\s#[\p{L}\p{N}_]+)+\s*$/u, "").trim();
  const ig = withHook(stripTags(raw.instagram_caption)).slice(0, 2200 - igTags.join(" ").length - 2);
  const fb = withHook(stripTags(raw.facebook_caption)).slice(0, 5000);
  const voice = isReel(format) ? fixed.map((s) => s.narration_text).filter(Boolean).join(" ") : "";
  return {
    ...raw, format, character_style_bible: bible, scenes: fixed, negative_prompt: NEGATIVE, hook_line: hook,
    instagram_caption: ig, facebook_caption: fb, instagram_hashtags: igTags, facebook_hashtags: fbTags,
    voiceover_script: voice || clean(raw.voiceover_script), first_comment: clean(raw.first_comment).slice(0, 1000), alt_text: clean(raw.alt_text).slice(0, 1000),
  };
}

/** Offline spec (no text AI available): plain but complete, so the pipeline still works. */
export function templateSpec(input: ArchitectInput, schoolName: string, whatsapp?: string | null): z.infer<typeof ProductionSpecSchema> {
  const rule = SCENES[input.format];
  const n = rule.min;
  const idea = clean(input.idea);
  const beats = ["Here is something every parent should know", `${idea}`, "Small daily habits make the biggest difference", "Our teachers guide every child step by step", "Join a school that cares", `Talk to ${schoolName} today`];
  return {
    title: idea.slice(0, 80), character_style_bible: "Warm 2D animation, soft shading, brand blue and golden yellow palette; a 9-year-old Indian schoolgirl with two plaits and a navy uniform, and her friendly teacher in a cream saree.",
    scenes: Array.from({ length: n }, (_, i) => ({
      visual_prompt: `Indian school scene showing ${idea.toLowerCase()}, moment ${i + 1} of ${n}`, camera: i === 0 ? "wide establishing shot, 24mm lens" : "medium shot, 50mm lens, eye level",
      lighting: "soft natural daylight", motion: i % 2 ? "slow push-in" : "gentle pan left to right", narration_text: beats[i % beats.length], duration_sec: rule.sec,
      slide_headline: i === 0 ? idea.split(" ").slice(0, 6).join(" ") : beats[i % beats.length].split(" ").slice(0, 6).join(" "), slide_subtext: i === n - 1 ? `WhatsApp ${whatsapp ?? "us"} to know more` : "",
    })),
    voiceover_script: "", hook_line: idea, instagram_caption: `${idea}\n\nMessage us on WhatsApp to know more.`, facebook_caption: `${idea}\n\nMessage us on WhatsApp to know more.`,
    instagram_hashtags: ["school", "parenting", "education", "learning", "gaya", "bihar", "cbse", "students"], facebook_hashtags: ["school", "education", "gaya"],
    first_comment: whatsapp ? `Questions? WhatsApp us at ${whatsapp}` : "", alt_text: `Picture about ${idea.toLowerCase()}.`,
  };
}

export async function buildProductionSpec(input: ArchitectInput): Promise<ProductionSpec & { provider: string }> {
  const { text: brand, school } = await brandBlock();
  const design = briefForPrompt(await getDesignBrief().catch(() => null));
  const info = FORMAT_INFO[input.format];
  const lang = input.language === "hi" ? "Hindi (Devanagari)" : input.language === "hinglish" ? "Hinglish (Roman script)" : "Indian English";
  const r = await ai.text({
    purpose: `pro_spec:${input.format}`, schema: ProductionSpecSchema, maxTokens: 8000, effort: "high",
    system: `You are a creative director and prompt engineer for a school's Facebook Page and Instagram. You turn a short idea into a complete production spec for AI image/video models and the post copy.
Rules:
- visual_prompt: one rich sentence with subject, action, setting, props and mood, specific to India (Bihar), never generic. camera: shot size + angle + lens (e.g. "low-angle medium shot, 35mm lens, shallow depth of field"). lighting: e.g. "golden-hour backlight with soft fill". motion (Reels): camera move and subject motion (e.g. "slow dolly-in while the girl raises her hand").
- People are AI-generated: never present them as the school's real students, staff or events. Children seen naturally, no child faces in sharp close-up.
- Never invent results, ranks, fees, discounts, admission dates or seats; only APPROVED FACTS may be stated. No "best school"/"No. 1". Never mention other schools.
- hook_line ≤ 125 characters, makes people tap "See more". instagram_caption: hook, 2–4 short lines with line breaks, one CTA (WhatsApp), ≤ 2,000 characters, no hashtags inside (put 8–12 targeted hashtags in instagram_hashtags, mixing local Gaya/Bihar, education and topic tags). facebook_caption: conversational, a bit longer, one CTA; 3–5 hashtags in facebook_hashtags. first_comment: a short follow-up with the WhatsApp number or a question that invites replies. alt_text: plain description of what the picture/video shows, for blind users.
- Everything in ${lang}, except prompts, camera, lighting and motion, which are always English.`,
    prompt: `Idea: ${input.idea}
Format: ${input.format} (${info.label}, ${info.aspect}). ${FORMAT_RULES[input.format]}
Tone/style preset: ${input.tone || "warm and trustworthy"}.
Channels: ${input.channels.join(" + ")}.
${brand}
${design}
Return JSON with every field. Use "" for fields that do not apply.`,
    templateFallback: () => templateSpec(input, school?.name ?? "our school", school?.whatsapp),
  });
  return { ...finaliseSpec(r.json!, input.format), provider: r.provider };
}
