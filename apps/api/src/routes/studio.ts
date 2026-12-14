import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../auth/session.js";
import { generateCopy } from "../content/captions.js";
import { selectHashtags } from "../content/hashtags.js";
import { loadBrandContext, renderCreative } from "../creative/compose.js";
import { SIZES, TEMPLATE_INFO, type TemplateName } from "../creative/templates.js";
import { artDirection } from "../creative/artDirection.js";
import { readMedia, saveMedia } from "../lib/storage.js";
import { badRequest } from "../lib/errors.js";
import { mediaDto } from "./media.js";
import { parse } from "./_util.js";

const CATEGORY = z.enum(["ACADEMIC", "SCHOOL_LIFE", "PARENT_TRUST", "ADMISSIONS", "PARENT_EDUCATION", "ACHIEVEMENT", "LOCAL", "BRAND"]);
const FORMAT = z.enum(["IMAGE", "CAROUSEL", "REEL", "STORY"]);
const TEMPLATES = Object.keys(TEMPLATE_INFO) as [TemplateName, ...TemplateName[]];
const SIZE = z.enum(["portrait", "square", "story"]);

export async function studioRoutes(app: FastifyInstance) {
  app.get("/templates", { preHandler: requireAuth() }, async () => ({ templates: TEMPLATE_INFO, sizes: SIZES }));

  /** Draft copy (captions, hook, hashtags) without saving a post. */
  app.post("/caption", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(z.object({ category: CATEGORY, format: FORMAT, language: z.enum(["en", "hi", "hinglish"]).default("en"), brief: z.string().max(3000).optional(), admissionCampaignId: z.string().optional() }), req.body);
    const camp = b.admissionCampaignId ? await prisma.admissionCampaign.findUnique({ where: { id: b.admissionCampaignId }, include: { classes: true } }) : null;
    const copy = await generateCopy({ category: b.category, format: b.format, language: b.language, brief: b.brief, admissionCampaign: camp, seed: `studio:${Date.now()}` });
    const hashtags = await selectHashtags({ category: b.category, platform: "INSTAGRAM", max: 8, extra: copy.hashtagIdeas, seed: String(Date.now()) });
    return { ...copy, hashtags };
  });

  /** Generate an AI illustration and store it in the media library (labelled AI-generated). */
  app.post("/image", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(z.object({ prompt: z.string().min(5).max(2000), size: SIZE.default("portrait"), category: CATEGORY.default("SCHOOL_LIFE"), artDirection: z.boolean().default(true) }), req.body);
    const size = SIZES[b.size];
    const brand = await loadBrandContext();
    const brief = artDirection({ scene: b.prompt, category: b.category, layout: b.size, seed: Date.now() % 100000, brandPrimary: brand.primary, brandSecondary: brand.secondary });
    const prompt = b.artDirection ? brief.prompt : `${b.prompt}. No text, letters or logos.`;
    const img = await ai.image({ purpose: "studio:image", prompt, negativePrompt: brief.negativePrompt, width: size.width, height: size.height });
    const origin = img.provider === "local_render" ? "RENDERED_CREATIVE" : "AI_GENERATED";
    const asset = await saveMedia({ data: img.data, mimeType: img.mimeType, origin, title: `AI image: ${b.prompt.slice(0, 80)}`, tags: ["studio", "illustrative"], aiProvider: img.provider, aiModel: img.model, aiPrompt: prompt, uploadedBy: req.user!.id, description: origin === "AI_GENERATED" ? "AI-generated illustrative image — not a real photograph." : undefined });
    return { media: mediaDto(asset), provider: img.provider };
  });

  /** Render a branded template (deterministic text) over an optional background from the library. */
  app.post("/render", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(z.object({
      template: z.enum(TEMPLATES), size: SIZE.default("portrait"), backgroundMediaId: z.string().optional(), save: z.boolean().default(false),
      data: z.object({ headline: z.string().min(1).max(200), subtext: z.string().max(300).optional(), cta: z.string().max(80).optional(), label: z.string().max(40).optional(), bullets: z.array(z.string().max(120)).max(4).optional(), attribution: z.string().max(80).optional(), academicYear: z.string().max(20).optional(), classes: z.array(z.string().max(20)).max(14).optional() }),
    }), req.body);
    let background: Buffer | undefined;
    if (b.backgroundMediaId) {
      const m = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: b.backgroundMediaId } });
      if (!m.approvedForUse) throw badRequest("This photo cannot be used: identifiable students without documented consent");
      background = await readMedia(m);
    }
    const jpg = await renderCreative({ template: b.template, size: SIZES[b.size], data: b.data, background, brand: await loadBrandContext() });
    if (!b.save) return { preview: `data:image/jpeg;base64,${jpg.toString("base64")}` };
    const asset = await saveMedia({ data: jpg, mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: `${TEMPLATE_INFO[b.template].label}: ${b.data.headline.slice(0, 80)}`, tags: ["studio", b.template], uploadedBy: req.user!.id });
    return { media: mediaDto(asset) };
  });

  /** AI video (text-to-video or image-to-video) through the configured video providers (built-in FFmpeg engine as free fallback). */
  app.post("/video", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(z.object({ prompt: z.string().min(5).max(2000), imageMediaId: z.string().optional(), durationSec: z.number().min(3).max(30).default(6) }), req.body);
    let image: Buffer | undefined;
    if (b.imageMediaId) image = await readMedia(await prisma.mediaAsset.findUniqueOrThrow({ where: { id: b.imageMediaId } }));
    const v = await ai.video({ purpose: "studio:video", prompt: b.prompt, image, durationSec: b.durationSec, width: 1080, height: 1920 });
    const asset = await saveMedia({ data: v.data, mimeType: v.mimeType, origin: v.provider === "local_ffmpeg" ? "RENDERED_CREATIVE" : "AI_GENERATED", title: `Video: ${b.prompt.slice(0, 80)}`, tags: ["studio", "video"], aiProvider: v.provider, aiModel: v.model, aiPrompt: b.prompt, uploadedBy: req.user!.id, width: 1080, height: 1920, durationSec: b.durationSec });
    return { media: mediaDto(asset), provider: v.provider };
  });

  /** Voiceover through the configured voice provider. */
  app.post("/voice", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(z.object({ text: z.string().min(2).max(1500), language: z.enum(["en", "hi", "hinglish"]).default("en") }), req.body);
    const v = await ai.voice({ purpose: "studio:voice", text: b.text, language: b.language });
    if (!v.data.length) throw badRequest("No voice provider is configured. Add ElevenLabs or Google TTS in AI Providers.");
    const asset = await saveMedia({ data: v.data, mimeType: v.mimeType, origin: "AI_GENERATED", title: `Voiceover: ${b.text.slice(0, 60)}`, tags: ["studio", "voice"], aiProvider: v.provider, aiModel: v.model, aiPrompt: b.text, uploadedBy: req.user!.id });
    return { media: mediaDto(asset), provider: v.provider };
  });
}
