import { env } from "./config/env.js";
import { prisma } from "./lib/db.js";
import { encrypt } from "./lib/crypto.js";
import { logger } from "./lib/logger.js";
import { hashPassword } from "./auth/password.js";
import { DEFAULT_HASHTAGS } from "./content/hashtags.js";
import { OCCASIONS } from "./content/occasions.js";
import { istToUtc } from "./lib/time.js";

/** Idempotent first-run setup. Safe to run on every start of api and worker. */
export async function bootstrap() {
  await prisma.schoolProfile.upsert({
    where: { id: "school" },
    create: {
      id: "school", name: "PM Modern Academy", shortName: "PMMA", board: "CBSE", schoolType: "CBSE-affiliated senior secondary school",
      locality: "Ashok Nagar", city: "Gaya", state: "Bihar", pinCode: "823001", classesOffered: "Nursery to Class XII",
      facilities: [], usps: [], languages: ["en", "hi", "hinglish"],
      audienceNotes: "Primary: parents aged 30–40 in Gaya city and nearby localities. Secondary: parents 25–45, grandparents, local educators, prospective students.",
    },
    update: {},
  });
  await prisma.brandKit.upsert({
    where: { id: "brand" },
    create: {
      id: "brand", tagline: "Strong roots. Modern wings.",
      doList: ["speak to parents as partners", "be warm and respectful", "keep sentences short", "use local Gaya context where natural"],
      dontList: ["use fear or shame", "make unverified claims", "use slang that parents may find disrespectful", "overuse emojis or hashtags"],
    },
    update: {},
  });

  if (!(await prisma.user.count())) {
    if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
      await prisma.user.create({ data: { email: env.ADMIN_EMAIL.toLowerCase(), name: env.ADMIN_NAME, role: "OWNER", passwordHash: await hashPassword(env.ADMIN_PASSWORD) } });
      logger.info({ email: env.ADMIN_EMAIL }, "created owner account from ADMIN_EMAIL/ADMIN_PASSWORD");
    } else {
      logger.warn("No users exist and ADMIN_EMAIL/ADMIN_PASSWORD are not set — set them in .env to create the first administrator");
    }
  }

  if (!(await prisma.postingRule.count())) {
    // Defaults from the brief: 07:30 / 13:30 / 19:00 IST; 1–2 posts daily, ~4 Reels and ~4 Stories a week.
    await prisma.postingRule.createMany({
      data: [
        { name: "Morning feed post", daysOfWeek: [1, 2, 3, 4, 5, 6, 7], timeOfDay: "07:30", formats: ["IMAGE", "CAROUSEL", "IMAGE"], platforms: ["FACEBOOK", "INSTAGRAM"], priority: 10 },
        { name: "Afternoon Reel", daysOfWeek: [2, 4, 6], timeOfDay: "13:30", formats: ["REEL"], platforms: ["FACEBOOK", "INSTAGRAM"], priority: 8 },
        { name: "Evening feed post", daysOfWeek: [1, 3, 5], timeOfDay: "19:00", formats: ["IMAGE", "CAROUSEL"], platforms: ["FACEBOOK", "INSTAGRAM"], priority: 6 },
        { name: "Sunday Reel", daysOfWeek: [7], timeOfDay: "19:00", formats: ["REEL"], platforms: ["FACEBOOK", "INSTAGRAM"], priority: 5 },
        { name: "Stories", daysOfWeek: [1, 3, 5, 6], timeOfDay: "13:30", formats: ["STORY"], platforms: ["INSTAGRAM", "FACEBOOK"], priority: 4 },
      ],
    });
  }

  for (const h of DEFAULT_HASHTAGS) {
    await prisma.hashtag.upsert({ where: { tag: h.tag }, create: { tag: h.tag, group: h.group, categories: h.categories, weight: h.weight ?? 1 }, update: {} });
  }

  for (const o of OCCASIONS) {
    const exists = await prisma.campaign.findFirst({ where: { kind: "festival", name: o.name, startsAt: istToUtc(o.date, "00:00") } });
    if (!exists) {
      await prisma.campaign.create({ data: { name: o.name, kind: "festival", description: o.theme, startsAt: istToUtc(o.date, "00:00"), endsAt: istToUtc(o.date, "23:59"), postsPerWeek: 1, categories: ["LOCAL"], formats: [o.format] } });
    }
  }

  // AI providers: built-in free providers always exist; keys from .env are imported once (encrypted).
  const providers: { capability: string; provider: string; label: string; key?: string; extra?: object; model?: string; priority: number; isFree: boolean; allowPaid: boolean; dailyLimit?: number; monthlyCostLimitUsd?: number; costPerUnitUsd?: number }[] = [
    { capability: "text", provider: "template", label: "Built-in templates (offline)", priority: 99, isFree: true, allowPaid: false },
    { capability: "image", provider: "local_render", label: "Built-in brand illustrations", priority: 99, isFree: true, allowPaid: false },
    { capability: "video", provider: "local_ffmpeg", label: "Built-in FFmpeg Reel engine", priority: 0, isFree: true, allowPaid: false },
    { capability: "voice", provider: "silent", label: "No voiceover", priority: 99, isFree: true, allowPaid: false },
  ];
  const allowPaid = process.env.AI_ALLOW_PAID === "true";
  const budget = Number(process.env.AI_MONTHLY_BUDGET_USD ?? 10);
  if (env.ANTHROPIC_API_KEY) providers.push({ capability: "text", provider: "anthropic", label: "Claude (Anthropic)", key: env.ANTHROPIC_API_KEY, model: "claude-opus-5-5", priority: 0, isFree: false, allowPaid, monthlyCostLimitUsd: budget });
  if (env.GEMINI_API_KEY) providers.push({ capability: "text", provider: "gemini", label: "Gemini (free tier)", key: env.GEMINI_API_KEY, model: "gemini-3.5-flash-lite", priority: 5, isFree: true, allowPaid: false, dailyLimit: 200 });
  if (env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID) {
    // Free allowance is 10,000 neurons/day: FLUX.2 klein ≈ 1,550 per 1 MP image (best quality), FLUX.1 schnell ≈ 50.
    const cf = { key: env.CLOUDFLARE_API_TOKEN, extra: { accountId: env.CLOUDFLARE_ACCOUNT_ID }, isFree: true, allowPaid: false };
    providers.push({ capability: "image", provider: "cloudflare", label: "Cloudflare FLUX.2 klein (best free quality)", model: "@cf/black-forest-labs/flux-2-klein-9b", priority: 0, dailyLimit: 5, ...cf });
    providers.push({ capability: "image", provider: "cloudflare", label: "Cloudflare FLUX.1 schnell (free, fast)", model: "@cf/black-forest-labs/flux-1-schnell", priority: 1, dailyLimit: 80, ...cf });
  }
  if (env.PEXELS_API_KEY) providers.push({ capability: "stock", provider: "pexels", label: "Pexels (free stock photos & video)", key: env.PEXELS_API_KEY, priority: 0, isFree: true, allowPaid: false, dailyLimit: 1500 });
  if (env.PIXABAY_API_KEY) providers.push({ capability: "stock", provider: "pixabay", label: "Pixabay (free stock photos & video)", key: env.PIXABAY_API_KEY, priority: 1, isFree: true, allowPaid: false, dailyLimit: 1500 });
  if (env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION) providers.push({ capability: "voice", provider: "azure_tts", label: "Azure Speech (free F0, Indian voices)", key: env.AZURE_SPEECH_KEY, extra: { region: env.AZURE_SPEECH_REGION }, priority: 0, isFree: true, allowPaid: false, dailyLimit: 150 });
  for (const p of providers) {
    const exists = await prisma.aiProviderConfig.findUnique({ where: { capability_provider_label: { capability: p.capability, provider: p.provider, label: p.label } } });
    if (exists) continue;
    await prisma.aiProviderConfig.create({
      data: {
        capability: p.capability, provider: p.provider, label: p.label, encryptedApiKey: p.key ? encrypt(p.key) : null, extra: p.extra, model: p.model,
        priority: p.priority, isFree: p.isFree, allowPaid: p.allowPaid, dailyLimit: p.dailyLimit, monthlyCostLimitUsd: p.monthlyCostLimitUsd, costPerUnitUsd: p.costPerUnitUsd ?? 0,
      },
    });
  }

  if (!(await prisma.notificationChannel.count()) && env.ADMIN_EMAIL) {
    await prisma.notificationChannel.create({ data: { kind: "email", target: env.ADMIN_EMAIL, events: [] } });
  }
}
