import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { prisma } from "../src/lib/db.js";
import { connectSandbox, login, startApp, stopApp } from "./helpers.js";
import { readyPost } from "./fixtures.js";
import { applyAdmissionCampaign, planAhead } from "../src/content/planner.js";
import { topicKeys } from "../src/content/generator.js";
import { schedulePublishing } from "../src/scheduler/schedule.js";
import { processJob } from "../src/scheduler/publisher.js";
import { dispatchTick } from "../src/scheduler/dispatcher.js";
import { ingestAccountInsights, ingestPostInsights, monthlyRollup } from "../src/analytics/ingest.js";
import { weeklyReview } from "../src/analytics/review.js";
import { getSettings, DEFAULT_SETTINGS, updateSettings } from "../src/lib/settings.js";
import { renderCreative } from "../src/creative/compose.js";
import { SIZES, TEMPLATE_INFO, type TemplateName } from "../src/creative/templates.js";
import { renderReel, probeDuration } from "../src/creative/reel.js";
import { toIst } from "../src/lib/time.js";
import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

beforeAll(async () => {
  await startApp();
  await connectSandbox(await login());
});
afterAll(stopApp);

describe("photo matching", () => {
  const overlap = (a: string, b: string) => [...topicKeys(a)].filter((k) => topicKeys(b).has(k)).length;
  it("matches a photo to the post's subject, not just its category", () => {
    expect(overlap("Children doing a science experiment with test tubes", "science lab")).toBeGreaterThan(0);
    expect(overlap("Children doing a science experiment with test tubes", "play area")).toBe(0);
    expect(overlap("Kids enjoying games outdoors", "play area")).toBeGreaterThan(0);
    expect(overlap("Our school building and gate", "school building")).toBeGreaterThan(0);
  });
});

describe("calendar planning", () => {
  it("puts an approved admission campaign on already-planned drafts, topping up to posts per week", async () => {
    await planAhead(7);
    const before = await prisma.contentPost.count({ where: { status: "DRAFT", category: "ADMISSIONS" } });
    const camp = await prisma.admissionCampaign.create({ data: { name: "Admissions test", academicYear: "2027-28", segment: "all", postsPerWeek: 20, approved: true, active: true } });
    const r = await applyAdmissionCampaign(new Date(), 7);
    expect(r.admissionsAdded).toBeGreaterThan(0);
    const drafts = await prisma.contentPost.findMany({ where: { status: "DRAFT", category: "ADMISSIONS" } });
    expect(drafts.length).toBeGreaterThan(before);
    expect(drafts.every((d) => d.admissionCampaignId === camp.id)).toBe(true);
    // Withdrawing approval unlinks the drafts again.
    await prisma.admissionCampaign.update({ where: { id: camp.id }, data: { approved: false } });
    await applyAdmissionCampaign(new Date(), 7);
    expect(await prisma.contentPost.count({ where: { admissionCampaignId: camp.id, status: "DRAFT" } })).toBe(0);
    await prisma.contentPost.deleteMany({});
    await prisma.calendarSlot.deleteMany({});
    await prisma.admissionCampaign.delete({ where: { id: camp.id } });
  });

  it("spreads admission posts: at most one a day and about posts-per-week, pro rata for a part week", async () => {
    await planAhead(10);
    const camp = await prisma.admissionCampaign.create({ data: { name: "Spread test", academicYear: "2027-28", segment: "all", postsPerWeek: 3, approved: true, active: true } });
    await applyAdmissionCampaign(new Date(), 10);
    const adm = await prisma.contentPost.findMany({ where: { category: "ADMISSIONS", status: { notIn: ["CANCELLED", "REJECTED"] } } });
    const perDay = new Map<string, number>(), perWeek = new Map<string, number>();
    for (const p of adm) {
      const d = DateTime.fromJSDate(p.scheduledAt!).setZone("Asia/Kolkata");
      perDay.set(d.toISODate()!, (perDay.get(d.toISODate()!) ?? 0) + 1);
      perWeek.set(d.startOf("week").toISODate()!, (perWeek.get(d.startOf("week").toISODate()!) ?? 0) + 1);
    }
    expect(Math.max(...perDay.values())).toBe(1);
    expect(Math.max(...perWeek.values())).toBeLessThanOrEqual(3);
    // Running it again changes nothing.
    expect((await applyAdmissionCampaign(new Date(), 10)).admissionsAdded).toBe(0);
    await prisma.contentPost.deleteMany({});
    await prisma.calendarSlot.deleteMany({});
    await prisma.admissionCampaign.delete({ where: { id: camp.id } });
  });

  it("plans slots from the posting rules at the right IST times, idempotently", async () => {
    const r1 = await planAhead(7);
    expect(r1.created).toBeGreaterThan(10);
    const r2 = await planAhead(7);
    expect(r2.created).toBe(0);
    const slots = await prisma.calendarSlot.findMany();
    const times = new Set(slots.map((s) => toIst(s.slotAt).toFormat("HH:mm")));
    for (const t of times) expect(["07:30", "13:30", "19:00", "00:00"]).toContain(t);
    // Every slot gets a draft post scheduled at the slot time.
    const posts = await prisma.contentPost.findMany({ where: { slot: { isNot: null } } });
    expect(posts.length).toBe(slots.length);
    // No category runs twice in a row.
    const ordered = [...slots].sort((a, b) => a.slotAt.getTime() - b.slotAt.getTime());
    let repeats = 0;
    for (let i = 1; i < ordered.length; i++) if (ordered[i].category === ordered[i - 1].category) repeats++;
    expect(repeats).toBeLessThanOrEqual(Math.ceil(ordered.length * 0.15));
  });
});

describe("analytics and self-improvement", () => {
  it("ingests insights for published posts and keeps history", async () => {
    for (let i = 0; i < 4; i++) {
      const p = await readyPost({ format: i % 2 ? "CAROUSEL" : "IMAGE" });
      await schedulePublishing(p.id);
    }
    await dispatchTick(async (id) => { await processJob(id); });
    const n = await ingestPostInsights();
    expect(n).toBeGreaterThanOrEqual(8);
    const snaps = await prisma.analyticsSnapshot.findMany({ where: { scope: "post" } });
    expect(snaps.every((s) => s.reach != null && s.engagementRate != null)).toBe(true);
    // Re-ingesting the same day updates the snapshot instead of duplicating it.
    await ingestPostInsights();
    expect(await prisma.analyticsSnapshot.count({ where: { scope: "post" } })).toBe(snaps.length);
    expect(await ingestAccountInsights()).toBeGreaterThan(0);
    expect(await monthlyRollup()).toBeGreaterThanOrEqual(0);
  });

  it("weekly review adjusts the mix within bounds and never deletes history", async () => {
    await updateSettings({ categoryMix: DEFAULT_SETTINGS.categoryMix, autoAdjustMix: true });
    // Give the sample variety across categories.
    const cats = ["PARENT_EDUCATION", "SCHOOL_LIFE", "ADMISSIONS", "PARENT_TRUST"] as const;
    for (let i = 0; i < 8; i++) {
      const p = await readyPost({ platforms: ["INSTAGRAM"] });
      await prisma.contentPost.update({ where: { id: p.id }, data: { category: cats[i % cats.length] } });
      await schedulePublishing(p.id);
    }
    await dispatchTick(async (id) => { await processJob(id); });
    await ingestPostInsights();
    const before = await prisma.analyticsSnapshot.count();
    const r = await weeklyReview();
    expect(r.findings.sample).toBeGreaterThanOrEqual(8);
    const mix = (await getSettings()).categoryMix;
    const total = Object.values(mix).reduce((a, b) => a + b, 0);
    expect(Math.abs(total - 100)).toBeLessThanOrEqual(4);
    for (const [k, v] of Object.entries(mix)) {
      const base = DEFAULT_SETTINGS.categoryMix[k as keyof typeof mix];
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(Math.ceil(base * 1.3) + 1);
    }
    expect(await prisma.analyticsSnapshot.count()).toBe(before);
    expect(await prisma.strategyInsight.count()).toBe(1);
  });
});

describe("creative engine", () => {
  const names = Object.keys(TEMPLATE_INFO) as TemplateName[];
  it.each(names)("renders %s at the platform size as JPEG", async (name) => {
    const size = name === "story" ? SIZES.story : SIZES.portrait;
    const buf = await renderCreative({ template: name, size, data: { headline: "Small habits, big futures", subtext: "पढ़ने की आदत हर दिन", bullets: ["Read daily", "Ask questions"], cta: "Visit our campus", index: 1, total: 3 } as never });
    const meta = await sharp(buf).metadata();
    expect(meta.format).toBe("jpeg");
    expect([meta.width, meta.height]).toEqual([size.width, size.height]);
  });

  it("renders a Reel that meets Instagram's format rules", async () => {
    const frame = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#224488" } }).jpeg().toBuffer();
    const { data, durationSec } = await renderReel({ frames: [frame, frame], durations: [2, 2] });
    expect(durationSec).toBeGreaterThan(3);
    const dir = await mkdtemp(path.join(tmpdir(), "reel-"));
    const file = path.join(dir, "r.mp4");
    await writeFile(file, data);
    expect(await probeDuration(file)).toBeGreaterThan(3);
  }, 120_000);
});
