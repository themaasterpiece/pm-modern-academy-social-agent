import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import sharp from "sharp";
import type { FastifyInstance } from "fastify";
import { prisma, prismaBase } from "../src/lib/db.js";
import { DEFAULT_ORG_ID, withOrg } from "../src/lib/tenant.js";
import { retryDelayMs } from "../src/ai/router.js";
import { finaliseSpec, templateSpec } from "../src/pro/promptArchitect.js";
import { buildAss, chunkWords } from "../src/pro/assembler.js";
import { estimateWordTimes, joinWav, readWav, sentences } from "../src/pro/voice.js";
import { avatarInput, clipSeconds, imageInput, imageToVideoInput, MODEL_CATALOG, priceText, RECOMMENDED, textToVideoInput } from "../src/pro/models.js";
import { sceneNeedsCampus } from "../src/pro/campus.js";
import { saveMedia } from "../src/lib/storage.js";
import { verifyFalWebhook } from "../src/pro/fal.js";
import { pollFal, proTags, runProStep } from "../src/pro/pipeline.js";
import { planProPosts, startDueProPosts } from "../src/pro/autoPlan.js";
import { updateSettings } from "../src/lib/settings.js";
import { toIst } from "../src/lib/time.js";
import { estimateCost, getProSettings, normaliseModels, proStatus, updateProSettings, DEFAULT_PRICES } from "../src/pro/config.js";
import { proExpiryReminders } from "../src/lib/orgExpiry.js";
import { api, createUser, login, startApp, stopApp, type Session } from "./helpers.js";

// ── A fake fal.ai queue: accepts any model, finishes at once, serves a picture of the requested size. ──
const FAL_PORT = 3997;
const submitted: { model: string; input: any; auth?: string }[] = [];
let fal: http.Server;
function startFakeFal() {
  let n = 0;
  fal = http.createServer(async (req, res) => {
    const url = new URL(req.url!, `http://127.0.0.1:${FAL_PORT}`);
    const send = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.method === "POST") {
      let raw = "";
      for await (const c of req) raw += c;
      const input = JSON.parse(raw);
      submitted.push({ model: url.pathname.slice(1), input, auth: req.headers.authorization });
      const id = `req-${++n}`;
      const size = typeof input.image_size === "object" ? input.image_size : { width: 1080, height: 1920 };
      return send(200, { request_id: id, status_url: `http://127.0.0.1:${FAL_PORT}/requests/${id}/status`, response_url: `http://127.0.0.1:${FAL_PORT}/requests/${id}?w=${size.width}&h=${size.height}` });
    }
    if (url.pathname.endsWith("/status")) return send(200, { status: "COMPLETED" });
    if (url.pathname.startsWith("/requests/")) return send(200, { images: [{ url: `http://127.0.0.1:${FAL_PORT}/img.jpg?w=${url.searchParams.get("w")}&h=${url.searchParams.get("h")}` }] });
    if (url.pathname === "/img.jpg") {
      const w = Number(url.searchParams.get("w")), h = Number(url.searchParams.get("h"));
      const img = await sharp({ create: { width: w, height: h, channels: 3, background: { r: 40 + (n * 30) % 200, g: 120, b: 180 } } }).jpeg().toBuffer();
      res.writeHead(200, { "content-type": "image/jpeg" });
      return res.end(img);
    }
    send(404, { error: "nope" });
  });
  return new Promise<void>((r) => fal.listen(FAL_PORT, "127.0.0.1", () => r()));
}

let app: FastifyInstance;
let owner: Session;

beforeAll(async () => {
  app = await startApp();
  owner = await login();
  await startFakeFal();
});
afterAll(async () => {
  await stopApp();
  await new Promise((r) => fal.close(r));
});

describe("Pro building blocks", () => {
  it("backs off on rate limits and overloads, but not on daily quotas or other errors", () => {
    expect(retryDelayMs("HTTP 429 RESOURCE_EXHAUSTED", 0)).toBeGreaterThanOrEqual(2000);
    expect(retryDelayMs("HTTP 503 UNAVAILABLE", 1)).toBeGreaterThanOrEqual(6000);
    expect(retryDelayMs('HTTP 429 {"retryDelay": "7s"}', 0)).toBeGreaterThanOrEqual(7000);
    expect(retryDelayMs("HTTP 429 quota GenerateRequestsPerDay exceeded", 0)).toBeNull();
    expect(retryDelayMs("HTTP 400 bad request", 0)).toBeNull();
    expect(retryDelayMs("HTTP 503", 5)).toBeLessThanOrEqual(20_500);
  });

  it("turns a raw spec into rich prompts and Meta-safe copy", () => {
    const raw = templateSpec({ idea: "Smart classrooms make science easy", format: "carousel", channels: ["INSTAGRAM", "FACEBOOK"] } as never, "PM Modern Academy", "9199313153");
    raw.hook_line = "H".repeat(200);
    raw.instagram_caption = `${"Long line. ".repeat(400)} #extra #tags`;
    raw.instagram_hashtags = Array.from({ length: 20 }, (_, i) => `#tag${i}`);
    raw.facebook_hashtags = ["a1x", "b2x", "c3x", "d4x", "e5x", "f6x", "g7x"];
    const s = finaliseSpec(raw, "carousel");
    expect(s.hook_line.length).toBeLessThanOrEqual(125);
    expect(s.instagram_hashtags).toHaveLength(12);
    expect(s.facebook_hashtags).toHaveLength(5);
    expect(s.instagram_caption.length + s.instagram_hashtags.join(" ").length + 2).toBeLessThanOrEqual(2200);
    expect(s.instagram_caption).not.toMatch(/#extra/);
    expect(s.scenes[0].visual_prompt).toMatch(/Camera: .*Lighting: .*Avoid: /);
    expect(s.scenes.length).toBeGreaterThanOrEqual(3);
    const tags = proTags(s);
    expect(tags.slice(0, 5)).toEqual(s.facebook_hashtags.map((t) => `#${t.replace(/^#/, "")}`));
    expect(tags.every((t) => t.startsWith("#"))).toBe(true);
  });

  it("makes 2–4 word subtitle chunks placed above the Reels buttons", () => {
    const words = estimateWordTimes("Every child learns faster when science is something they can see and touch every day", 8);
    const chunks = chunkWords(words);
    expect(chunks.every((c) => c.text.split(" ").length <= 4)).toBe(true);
    const ass = buildAss(words);
    expect(ass).toMatch(/PlayResX: 1080/);
    expect(ass).toMatch(/,440,/); // MarginV
    expect(ass.match(/^Dialogue:/gm)!.length).toBe(chunks.length);
  });

  it("estimates job cost from the price table", () => {
    expect(estimateCost("photo_post")).toBe(0.05);
    expect(estimateCost("carousel", undefined, { slides: 5 })).toBe(0.25);
    expect(estimateCost("cinematic_reel", undefined, { scenes: 3 })).toBeCloseTo(1.68, 2);
  });

  it("uses quality-first models by default, keeps old ones selectable, and prices each from the list", () => {
    expect(RECOMMENDED).toEqual({ image: "fal-ai/flux-2-pro", cinematic: "fal-ai/kling-video/v3/pro/text-to-video", imageToVideo: "fal-ai/kling-video/v3/pro/image-to-video", avatar: "fal-ai/bytedance/omnihuman/v1.5" });
    // Old defaults move to the new ones (fal retired Kling 2.1); old models stay in the list.
    const n = normaliseModels({ image: "fal-ai/flux/dev", cinematic: "fal-ai/kling-video/v2.1/standard/text-to-video", imageToVideo: "fal-ai/veo3.1/fast/image-to-video", avatar: "my/custom-avatar" }, { ...DEFAULT_PRICES, avatarPerSec: 0.33 });
    expect(n.models).toMatchObject({ image: "fal-ai/flux-2-pro", cinematic: RECOMMENDED.cinematic, imageToVideo: "fal-ai/veo3.1/fast/image-to-video", avatar: "my/custom-avatar" });
    expect(n.prices).toMatchObject({ imageEach: 0.05, cinematicPerSec: 0.112, imageToVideoPerSec: 0.1, avatarPerSec: 0.33 });
    expect(MODEL_CATALOG.image.some((m) => m.id === "fal-ai/flux/dev" && m.legacy)).toBe(true);
    expect(priceText({ price: 0.112, unit: "second" })).toBe("$0.112/s · $6.72 a minute");
    expect(priceText({ price: 0.05, unit: "image" })).toBe("$0.05 a picture");
    // Veo makes 6 s clips, so estimates use 6 s.
    expect(clipSeconds("fal-ai/veo3.1")).toBe(6);
    expect(estimateCost("cinematic_reel", { ...DEFAULT_PRICES, cinematicPerSec: 0.2 }, { scenes: 3, models: { ...RECOMMENDED, cinematic: "fal-ai/veo3.1" } })).toBeCloseTo(3.6, 2);
  });

  it("sends each model the input it expects: vertical, no generated sound, highest resolution", () => {
    expect(textToVideoInput(RECOMMENDED.cinematic, "p", "n")).toMatchObject({ aspect_ratio: "9:16", duration: "5", generate_audio: false });
    expect(textToVideoInput("fal-ai/veo3.1", "p", "n")).toMatchObject({ aspect_ratio: "9:16", duration: "6s", resolution: "1080p", generate_audio: false });
    const i2v = imageToVideoInput(RECOMMENDED.imageToVideo, "p", "https://x/a.jpg", "n");
    expect(i2v).toMatchObject({ start_image_url: "https://x/a.jpg", generate_audio: false });
    expect(i2v).not.toHaveProperty("image_url");
    expect(avatarInput(RECOMMENDED.avatar, "i", "a", 22)).toMatchObject({ resolution: "1080p" });
    expect(avatarInput(RECOMMENDED.avatar, "i", "a", 34)).toMatchObject({ resolution: "720p" });
    expect(avatarInput("veed/fabric-1.0", "i", "a", 20)).toMatchObject({ resolution: "720p" });
    expect(imageInput("fal-ai/nano-banana-pro", "p", { width: 1080, height: 1350 })).toMatchObject({ aspect_ratio: "4:5", resolution: "2K" });
    expect(imageInput(RECOMMENDED.image, "p", { width: 1080, height: 1920 })).toMatchObject({ image_size: { width: 1080, height: 1920 } });
  });

  it("joins Sarvam's per-sentence WAVs with exact sentence starts", () => {
    expect(sentences("Namaste parents! Our science lab is ready. आइए देखें।")).toEqual(["Namaste parents!", "Our science lab is ready.", "आइए देखें।"]);
    const wav = (sec: number) => {
      const rate = 24000, data = Buffer.alloc(rate * 2 * sec), h = Buffer.alloc(44);
      h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12); h.writeUInt32LE(16, 16);
      h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
      h.write("data", 36); h.writeUInt32LE(data.length, 40);
      return Buffer.concat([h, data]);
    };
    const joined = readWav(joinWav([readWav(wav(1)), readWav(wav(2))], 0.5));
    expect(joined.data.length / joined.byteRate).toBeCloseTo(3.5, 3);
  });

  it("uses a campus photo only where a scene shows the school itself", () => {
    expect(sceneNeedsCampus("Students working in our science lab")).toBe(true);
    expect(sceneNeedsCampus("A tour of the school building and playground")).toBe(true);
    expect(sceneNeedsCampus("A mother helps her son pack a healthy tiffin at home")).toBe(false);
  });

  it("accepts only correctly signed fal.ai webhooks", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const x = (publicKey.export({ format: "jwk" }) as { x: string }).x;
    const body = Buffer.from(JSON.stringify({ request_id: "r1", status: "OK", payload: {} }));
    const ts = String(Math.floor(Date.now() / 1000));
    const msg = ["r1", "user-1", ts, createHash("sha256").update(body).digest("hex")].join("\n");
    const headers = { "x-fal-webhook-request-id": "r1", "x-fal-webhook-user-id": "user-1", "x-fal-webhook-timestamp": ts, "x-fal-webhook-signature": sign(null, Buffer.from(msg), privateKey).toString("hex") };
    expect(await verifyFalWebhook(headers, body, [{ x }])).toBe(true);
    expect(await verifyFalWebhook(headers, Buffer.from(`${body} `), [{ x }])).toBe(false);
    expect(await verifyFalWebhook({ ...headers, "x-fal-webhook-timestamp": String(Number(ts) - 3600) }, body, [{ x }])).toBe(false);
    const res = await app.inject({ method: "POST", url: "/api/webhooks/fal", payload: body, headers: { "content-type": "application/json" } });
    expect(res.statusCode).toBe(401);
  });
});

describe("Pro plan and Studio", () => {
  it("is locked on the Basic plan; the organization's admin can request it and the platform owner switches it on", async () => {
    const admin = await createUser("ADMIN", "proadmin@test.local");
    const st = (await api(admin).get("/api/pro/status")).json();
    expect(st.active).toBe(false);
    const editor = await createUser("EDITOR", "proeditor-req@test.local");
    expect((await api(editor).post("/api/pro/request", {})).statusCode).toBe(403);
    const rq = await api(admin).post("/api/pro/request", { note: "Please enable for admissions season" });
    expect(rq.statusCode).toBe(200);
    expect((await api(admin).get("/api/pro/status")).json().requested).toBeTruthy();
    const row = (await api(owner).get("/api/admin/orgs")).json().find((o: { id: string }) => o.id === DEFAULT_ORG_ID);
    expect(row.proRequestedAt).toBeTruthy();
    expect(await prisma.notification.count({ where: { title: { startsWith: "Pro requested" } } })).toBeGreaterThan(0);
    expect((await api(admin).post("/api/pro/jobs", { format: "photo_post", idea: "Science week fun", channels: ["INSTAGRAM"] })).statusCode).toBe(402);
    expect((await api(admin).patch(`/api/admin/orgs/${DEFAULT_ORG_ID}`, { plan: "pro" })).statusCode).toBe(403);
    const up = await api(owner).patch(`/api/admin/orgs/${DEFAULT_ORG_ID}`, { plan: "pro", proPriceMonthly: 2999 });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toMatchObject({ plan: "pro", proPriceMonthly: 2999 });
    expect((await api(admin).get("/api/pro/status")).json().active).toBe(true);
  });

  it("refuses to start without a fal.ai key, and the key stays out of everyday posts", async () => {
    const r = await api(owner).post("/api/pro/jobs", { format: "photo_post", idea: "Science week fun", channels: ["INSTAGRAM"] });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toMatch(/fal\.ai key/);
    const add = await api(owner).post("/api/providers", { capability: "video", provider: "fal_video", label: "fal.ai (Pro Studio)", apiKey: "fal-test-key-123", isFree: false, allowPaid: true, monthlyCostLimitUsd: 5, extra: { proOnly: "true" } });
    expect(add.statusCode).toBe(200);
    const st = (await api(owner).get("/api/pro/status")).json();
    expect(st.ready.fal).toBe(true);
    expect(st.ready.falCapUsd).toBe(5);
  });

  it("makes a carousel end to end: spec → fal.ai pictures → cards → post waiting for approval", async () => {
    const r = await api(owner).post("/api/pro/jobs", { format: "carousel", idea: "How our smart classrooms make science easy", channels: ["INSTAGRAM", "FACEBOOK"] });
    expect(r.statusCode).toBe(200);
    const jobId = r.json().id;
    await withOrg(DEFAULT_ORG_ID, () => runProStep(jobId));
    let job = await prismaBase.proJob.findUniqueOrThrow({ where: { id: jobId }, include: { tasks: true } });
    expect(job.stage).toBe("media");
    expect(job.tasks.length).toBeGreaterThanOrEqual(3);
    expect(job.tasks.every((t) => t.state === "submitted")).toBe(true);
    expect(submitted[0].auth).toBe("Key fal-test-key-123");
    expect(submitted[0].model).toBe("fal-ai/flux-2-pro");
    expect(submitted[0].input.image_size).toEqual({ width: 1080, height: 1350 });
    expect(submitted[0].input.prompt).toMatch(/Avoid: /);

    expect((await pollFal()).finished).toBe(job.tasks.length);
    job = await prismaBase.proJob.findUniqueOrThrow({ where: { id: jobId }, include: { tasks: true } });
    expect(job.stage).toBe("render");
    expect(job.costUsd).toBeCloseTo(0.05 * job.tasks.length, 5);

    await withOrg(DEFAULT_ORG_ID, () => runProStep(jobId));
    const view = (await api(owner).get(`/api/pro/jobs/${jobId}`)).json();
    expect(view.status).toBe("ready");
    expect(view.post.status).toBe("PENDING_APPROVAL");
    expect(view.post.format).toBe("CAROUSEL");
    expect(view.post.media).toHaveLength(job.tasks.length);
    expect(view.post.media[0]).toMatchObject({ width: 1080, height: 1350 });
    expect(view.post.hashtags.every((h: string) => h.startsWith("#"))).toBe(true);
    expect(view.post.safetyNotes.metaSpec.issues).toEqual([]);
    const usage = await prisma.aiUsage.count({ where: { providerName: "fal" } });
    expect(usage).toBe(job.tasks.length);

    // Captions, first comment and alt text are editable, then re-checked against Meta's limits.
    const ed = await api(owner).patch(`/api/posts/${view.post.id}`, { firstComment: "WhatsApp 9199313153 for a visit", altText: "Children doing a science experiment" });
    expect(ed.statusCode).toBe(200);
    const v = (await api(owner).post(`/api/pro/jobs/${jobId}/validate`)).json();
    expect(v.ok).toBe(true);
  }, 120_000);

  it("puts the school's own matching photo on a slide about the school, and AI pictures elsewhere", async () => {
    const photo = await withOrg(DEFAULT_ORG_ID, async () => saveMedia({
      data: await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 10, g: 140, b: 60 } } }).jpeg().toBuffer(),
      mimeType: "image/jpeg", origin: "REAL_SCHOOL_PHOTO", title: "Science lab", tags: ["science lab", "lab"], width: 1200, height: 1500,
    }));
    await prismaBase.mediaAsset.update({ where: { id: photo.id }, data: { approvedForUse: true } });
    const before = submitted.length;
    const r = await api(owner).post("/api/pro/jobs", { format: "photo_post", idea: "Our science lab is ready for young scientists", channels: ["FACEBOOK"] });
    const jobId = r.json().id;
    await withOrg(DEFAULT_ORG_ID, () => runProStep(jobId));
    let job = await prismaBase.proJob.findUniqueOrThrow({ where: { id: jobId }, include: { tasks: true } });
    expect(job.tasks).toHaveLength(1);
    expect(job.tasks[0]).toMatchObject({ model: "campus-photo", state: "done", mediaId: photo.id, costUsd: 0 });
    expect(submitted.length).toBe(before); // nothing paid
    expect(job.stage).toBe("render");
    await withOrg(DEFAULT_ORG_ID, () => runProStep(jobId));
    job = await prismaBase.proJob.findUniqueOrThrow({ where: { id: jobId }, include: { tasks: true } });
    expect(job.status).toBe("ready");
    const post = await prismaBase.contentPost.findUniqueOrThrow({ where: { id: job.postId! }, include: { media: { include: { media: true } } } });
    expect(post.media[0].media.description).toMatch(/school's own photo/);
    // Switched off: AI pictures only.
    await withOrg(DEFAULT_ORG_ID, () => updateProSettings({ campusPhotos: false }));
    const r2 = await api(owner).post("/api/pro/jobs", { format: "photo_post", idea: "Our science lab is ready for young scientists", channels: ["FACEBOOK"] });
    await withOrg(DEFAULT_ORG_ID, () => runProStep(r2.json().id));
    const t2 = await prismaBase.proTask.findMany({ where: { jobId: r2.json().id } });
    expect(t2[0].model).toBe(RECOMMENDED.image);
    await withOrg(DEFAULT_ORG_ID, () => updateProSettings({ campusPhotos: true }));
    expect((await withOrg(DEFAULT_ORG_ID, () => getProSettings())).campusPhotos).toBe(true);
    await prismaBase.mediaAsset.update({ where: { id: photo.id }, data: { approvedForUse: false } });
  }, 120_000);

  it("makes a photo Reel that meets Meta's Reels spec", async () => {
    const r = await api(owner).post("/api/pro/jobs", { format: "photo_carousel_reel", idea: "A day of joyful learning at school", channels: ["INSTAGRAM"] });
    const jobId = r.json().id;
    await withOrg(DEFAULT_ORG_ID, () => runProStep(jobId));
    await pollFal();
    await withOrg(DEFAULT_ORG_ID, () => runProStep(jobId));
    const job = await prismaBase.proJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.error).toBeNull();
    expect(job.status).toBe("ready");
    const post = await prismaBase.contentPost.findUniqueOrThrow({ where: { id: job.postId! }, include: { media: { include: { media: true } } } });
    expect(post.format).toBe("REEL");
    const video = post.media[0].media;
    expect(video).toMatchObject({ mimeType: "video/mp4", width: 1080, height: 1920 });
    expect(video.durationSec!).toBeGreaterThanOrEqual(3);
    expect(video.durationSec!).toBeLessThanOrEqual(90);
  }, 180_000);

  it("editors need the owner's permission; owners and admins always have it", async () => {
    const editor = await createUser("EDITOR", "proeditor@test.local");
    const body = { format: "photo_post", idea: "Library reading hour", channels: ["FACEBOOK"] };
    expect((await api(editor).get("/api/pro/status")).json().canUse).toBe(false);
    const denied = await api(editor).post("/api/pro/jobs", body);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toBe("pro_not_allowed");
    expect((await api(editor).get("/api/pro/access")).statusCode).toBe(403);
    const acc = (await api(owner).get("/api/pro/access")).json();
    expect(acc.members.find((m: { email: string }) => m.email === "proeditor@test.local")).toMatchObject({ allowed: false, fixed: false });
    expect(acc.members.find((m: { role: string }) => m.role === "OWNER")).toMatchObject({ allowed: true, fixed: true });
    expect((await api(owner).put("/api/pro/access", { userIds: [editor.userId] })).statusCode).toBe(200);
    expect((await api(editor).get("/api/pro/status")).json().canUse).toBe(true);
    expect((await api(editor).post("/api/pro/jobs", body)).statusCode).toBe(200);
    await api(owner).put("/api/pro/access", { userIds: [] });
    expect((await api(editor).post("/api/pro/jobs", body)).statusCode).toBe(403);
  });

  it("can cancel and retry a job without paying twice for finished pictures", async () => {
    const r = await api(owner).post("/api/pro/jobs", { format: "photo_post", idea: "Library reading hour", channels: ["FACEBOOK"] });
    const jobId = r.json().id;
    expect((await api(owner).post(`/api/pro/jobs/${jobId}/cancel`)).json().status).toBe("cancelled");
    const re = await api(owner).post(`/api/pro/jobs/${jobId}/retry`);
    expect(re.statusCode).toBe(200);
    expect(re.json()).toMatchObject({ status: "running", stage: "prompt" });
  });

  it("proposes a monthly Pro plan with the expected output; nothing is made until it is approved, then it is made and posted automatically", async () => {
    await withOrg(DEFAULT_ORG_ID, () => updateSettings({ postingHours: { start: 7, end: 21 } }));
    expect((await api(owner).patch("/api/pro/settings", { autoPlan: { time: "23:30" } })).statusCode).toBe(400);
    await withOrg(DEFAULT_ORG_ID, () => updateSettings({ postingHours: { start: 0, end: 24 } }));
    const save = await api(owner).patch("/api/pro/settings", { autoPlan: { enabled: true, postsPerMonth: 6, monthlyBudgetUsd: 0.5, gapDays: [3, 4], time: "17:30", channels: ["FACEBOOK", "INSTAGRAM"], formats: ["carousel", "photo_post", "cinematic_reel"] } });
    expect(save.statusCode).toBe(200);
    const month = toIst(new Date()).toFormat("yyyy-MM");
    const nextMonth = toIst(new Date()).plus({ months: 1 }).toFormat("yyyy-MM");
    const ap = api(owner);
    await ap.post("/api/pro/plan/propose", { month: nextMonth });
    const plan = (await ap.get(`/api/pro/plan?month=${nextMonth}`)).json();
    const items = plan.items as any[];
    expect(items.length).toBeGreaterThanOrEqual(4);
    expect(items.length).toBeLessThanOrEqual(6);
    expect(plan.usd).toBeLessThanOrEqual(0.5);
    expect(items.every((i) => i.status === "proposed" && i.format !== "cinematic_reel")).toBe(true);
    // Expected output: hook, scenes with pictures, captions, hashtags; 3–4 days apart at 5:30 PM.
    expect(items[0].expected.hook.length).toBeGreaterThan(5);
    expect(items[0].expected.scenes.length).toBeGreaterThanOrEqual(1);
    expect(items[0].expected.instagramCaption.length).toBeGreaterThan(10);
    const days = items.map((i) => toIst(new Date(i.at)));
    for (let k = 1; k < days.length; k++) expect([3, 4]).toContain(Math.round(days[k].startOf("day").diff(days[k - 1].startOf("day"), "days").days));
    expect(days.every((d) => d.toFormat("HH:mm") === "17:30")).toBe(true);
    // Proposing again adds nothing. No fal.ai request was made for a proposal.
    const sentBefore = submitted.length;
    expect((await ap.post("/api/pro/plan/propose", { month: nextMonth })).json().planned).toBe(0);
    expect(await prismaBase.calendarSlot.count({ where: { postId: items[0].postId } })).toBe(1);

    // Changing an idea rewrites the expected output; removing frees the day.
    const redo = await ap.post(`/api/pro/plan/items/${items[1].jobId}/redo`, { idea: "Our annual science fair: young scientists at work" });
    expect(redo.json().idea).toMatch(/science fair/);
    expect((await ap.del(`/api/pro/plan/items/${items[2].jobId}`)).statusCode).toBe(200);

    // An unapproved item that comes due is skipped, never paid for.
    await prismaBase.contentPost.update({ where: { id: items[0].postId }, data: { scheduledAt: new Date(Date.now() + 6 * 3600_000) } });
    await withOrg(DEFAULT_ORG_ID, () => startDueProPosts());
    expect((await prismaBase.contentPost.findUniqueOrThrow({ where: { id: items[0].postId } })).status).toBe("DRAFT"); // still time to approve
    await prismaBase.contentPost.update({ where: { id: items[0].postId }, data: { scheduledAt: new Date(Date.now() + 2 * 3600_000) } });
    expect((await withOrg(DEFAULT_ORG_ID, () => startDueProPosts())).skipped).toBeGreaterThanOrEqual(1);
    expect((await prismaBase.contentPost.findUniqueOrThrow({ where: { id: items[0].postId } })).status).toBe("CANCELLED");
    expect(submitted.length).toBe(sentBefore);

    // Approve the plan (approval operating mode stays on): due items are made from the approved spec and scheduled automatically.
    const ok = await ap.post("/api/pro/plan/approve", { month: nextMonth });
    expect(ok.json().approved).toBe(items.length - 2);
    const target = items[1];
    await prismaBase.contentPost.update({ where: { id: target.postId }, data: { scheduledAt: new Date(Date.now() + 5 * 3600_000) } });
    expect((await withOrg(DEFAULT_ORG_ID, () => startDueProPosts())).started).toBe(1);
    await withOrg(DEFAULT_ORG_ID, () => runProStep(target.jobId));
    await pollFal();
    await withOrg(DEFAULT_ORG_ID, () => runProStep(target.jobId));
    const made = await prismaBase.contentPost.findUniqueOrThrow({ where: { id: target.postId } });
    expect(made.status).toBe("SCHEDULED");
    expect(made.autonomous).toBe(true);
    expect(made.brief).toMatch(/science fair/);
    expect(await prismaBase.publishingJob.count({ where: { postId: target.postId } })).toBe(2);
    expect(submitted.length).toBeGreaterThan(sentBefore);

    // Switching it off removes what is not made yet.
    await ap.patch("/api/pro/settings", { autoPlan: { enabled: false } });
    expect(await prismaBase.proJob.count({ where: { createdBy: "auto", status: { in: ["proposed", "approved"] } } })).toBe(0);
    expect((await prismaBase.contentPost.findUniqueOrThrow({ where: { id: target.postId } })).status).toBe("SCHEDULED");
    void month;
  }, 120_000);

  it("follows the licence: Pro needs an end date, stays within the paid period, and switches off when it ends", async () => {
    const created = await api(owner).post("/api/admin/orgs", { name: "Pro Licence School", expiresAt: "2099-03-31" });
    const org = created.json().org;
    expect((await api(owner).patch(`/api/admin/orgs/${org.id}`, { plan: "pro" })).json().message).toMatch(/paid until/);
    expect((await api(owner).patch(`/api/admin/orgs/${org.id}`, { plan: "pro", proUntil: "2100-01-01" })).json().message).toMatch(/beyond/);
    const ok = await api(owner).patch(`/api/admin/orgs/${org.id}`, { plan: "pro", proUntil: "2099-01-31", proPriceMonthly: 1500 });
    expect(ok.json()).toMatchObject({ plan: "pro", proUntil: "2099-01-31", proActive: true });
    expect((await proStatus(org.id)).active).toBe(true);

    // 20 days before the end: the 30-day reminder (once), then 10 days before: the 15-day one.
    const end = new Date("2099-01-31T18:00:00Z");
    const r1 = await proExpiryReminders(new Date(end.getTime() - 20 * 86400_000));
    expect(r1.sent).toContain("pro-licence-school:30");
    expect((await proExpiryReminders(new Date(end.getTime() - 19 * 86400_000))).sent).not.toContain("pro-licence-school:30");
    expect((await proExpiryReminders(new Date(end.getTime() - 10 * 86400_000))).sent).toContain("pro-licence-school:15");

    // After the end date Pro is off (Basic keeps working), and the platform owner is told.
    const after = new Date(end.getTime() + 86400_000);
    expect(await proStatus(org.id, after)).toMatchObject({ active: false, reason: "pro_ended" });
    expect((await proExpiryReminders(after)).sent).toContain("pro-licence-school:end");
    expect(await prismaBase.notification.count({ where: { organizationId: DEFAULT_ORG_ID, title: { startsWith: "Pro Licence School: Pro" } } })).toBe(3);

    // An ended Pro refuses new jobs and stops unfinished ones.
    await api(owner).patch(`/api/admin/orgs/${DEFAULT_ORG_ID}`, { proUntil: "2020-01-01" });
    const admin = await createUser("ADMIN", "proadmin@test.local");
    const refused = await api(admin).post("/api/pro/jobs", { format: "photo_post", idea: "Library reading hour", channels: ["FACEBOOK"] });
    expect(refused.statusCode).toBe(402);
    expect(refused.json().message).toMatch(/ended/);
    const running = await prismaBase.proJob.findFirst({ where: { organizationId: DEFAULT_ORG_ID, status: "running" } });
    if (running) {
      await withOrg(DEFAULT_ORG_ID, () => runProStep(running.id));
      expect((await prismaBase.proJob.findUniqueOrThrow({ where: { id: running.id } })).error).toMatch(/subscription ended/);
    }
    await api(owner).patch(`/api/admin/orgs/${DEFAULT_ORG_ID}`, { proUntil: null });
  });
});
