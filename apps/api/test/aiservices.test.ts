import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../src/lib/db.js";
import { startApp, stopApp } from "./helpers.js";
import { artDirection, colourName } from "../src/creative/artDirection.js";
import { cloudflareImageProvider } from "../src/ai/providers/cloudflare.js";
import { azureTtsProvider } from "../src/ai/providers/voice.js";
import { pexelsProvider, pixabayProvider } from "../src/ai/providers/stock.js";
import { geminiTextProvider } from "../src/ai/providers/gemini.js";
import { z } from "zod";
import { ai, providerOverrides } from "../src/ai/router.js";
import { generatePost } from "../src/content/generator.js";
import { probeDuration, runFfmpeg } from "../src/creative/reel.js";
import { updateSettings } from "../src/lib/settings.js";
import type { StockRequest, StockResult } from "../src/ai/types.js";

// ---- tiny fake HTTP server for provider wire-format tests ----
type Seen = { method: string; url: string; headers: IncomingMessage["headers"]; body: Buffer };
let server: Server;
let base = "";
const seen: Seen[] = [];
let png: Buffer, jpg: Buffer, mp4: Buffer;
let geminiCalls = 0;

function last(prefix: string) {
  return [...seen].reverse().find((s) => s.url.startsWith(prefix))!;
}

beforeAll(async () => {
  await startApp();
  png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#3366aa" } }).png().toBuffer();
  jpg = await sharp({ create: { width: 1200, height: 1600, channels: 3, background: "#88aa55" } }).jpeg().toBuffer();
  const dir = await mkdtemp(path.join(tmpdir(), "stockclip-"));
  const f = path.join(dir, "clip.mp4");
  await runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=720x1280:rate=30:duration=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", f]);
  mp4 = await readFile(f);

  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const s: Seen = { method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks) };
      seen.push(s);
      const u = new URL(req.url!, "http://x");
      const json = (o: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
      if (u.pathname.endsWith(":generateContent")) {
        geminiCalls++;
        const txt = geminiCalls === 1 ? '{"headline": 5}' : '{"headline": "Raise a reader"}';
        return json({ candidates: [{ content: { parts: [{ text: txt }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
      }
      if (u.pathname.includes("/ai/run/")) return json({ success: true, result: { image: png.toString("base64") } });
      if (u.pathname === "/cognitiveservices/v1") { res.setHeader("content-type", "audio/mpeg"); return res.end(Buffer.from("ID3fake-mp3")); }
      if (u.pathname === "/v1/search") return json({ photos: [
        { id: 11, width: 800, height: 600, url: "https://www.pexels.com/photo/11/", photographer: "Small", src: { original: `${base}/file/p11.jpg`, large2x: `${base}/file/p11.jpg`, portrait: "" } },
        { id: 12, width: 3000, height: 4000, url: "https://www.pexels.com/photo/12/", photographer: "Asha K", src: { original: `${base}/file/p12.jpg`, large2x: `${base}/file/p12.jpg`, portrait: "" } },
      ] });
      if (u.pathname === "/videos/search") return json({ videos: [
        { id: 21, width: 1080, height: 1920, url: "https://www.pexels.com/video/21/", duration: 12, user: { name: "Ravi P" }, video_files: [
          { id: 1, quality: "sd", file_type: "video/mp4", width: 360, height: 640, link: `${base}/file/v21-sd.mp4` },
          { id: 2, quality: "hd", file_type: "video/mp4", width: 1080, height: 1920, link: `${base}/file/v21-hd.mp4` },
        ] },
      ] });
      if (u.pathname === "/api/") return json({ totalHits: 1, hits: [{ id: 31, pageURL: "https://pixabay.com/photos/31/", user: "meera", imageWidth: 4000, imageHeight: 6000, largeImageURL: `${base}/file/x31.jpg` }] });
      if (u.pathname === "/api/videos/") return json({ totalHits: 1, hits: [{ id: 41, pageURL: "https://pixabay.com/videos/41/", user: "dev", duration: 15, videos: {
        large: { url: `${base}/file/x41-l.mp4`, width: 1080, height: 1920, size: 1000 }, medium: { url: `${base}/file/x41-m.mp4`, width: 720, height: 1280, size: 500 },
        small: { url: "", width: 0, height: 0, size: 0 }, tiny: { url: "", width: 0, height: 0, size: 0 } } }] });
      if (u.pathname.startsWith("/file/")) { res.setHeader("content-type", u.pathname.endsWith(".mp4") ? "video/mp4" : "image/jpeg"); return res.end(u.pathname.endsWith(".mp4") ? mp4 : jpg); }
      res.statusCode = 404; res.end("not found");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);

afterAll(async () => {
  server?.close();
  await stopApp();
});

describe("art direction", () => {
  it("turns a scene into a photographic brief with safe framing and stock queries", () => {
    const a = artDirection({ scene: "Indian students in school uniform doing a science experiment with a teacher, bright lab", category: "ACADEMIC", layout: "portrait", seed: 7, brandPrimary: "#0B3D91", brandSecondary: "#F2A900" });
    expect(a.prompt).toMatch(/^Editorial documentary photograph/);
    expect(a.prompt).toMatch(/Gaya, Bihar/);
    expect(a.prompt).toMatch(/no child faces in sharp close-up/);
    expect(a.prompt).toMatch(/navy blue and saffron yellow/);
    expect(a.prompt).toMatch(/lower third for a headline/);
    expect(a.prompt).toMatch(/no text, letters/);
    expect(a.negativePrompt).toMatch(/extra fingers/);
    expect(a.stockQueries[0]).toBe("indian students science lab");
    expect(a.stockQueries).toContain("indian students science");
    expect(a.stockQueries.length).toBeLessThanOrEqual(4);
  });

  it("varies the shot by seed and adapts the layout for 9:16", () => {
    const shots = new Set([0, 1, 2, 3, 4].map((s) => artDirection({ scene: "library", category: "SCHOOL_LIFE", layout: "story", seed: s }).shot));
    expect(shots.size).toBe(5);
    expect(artDirection({ scene: "x", category: "BRAND", layout: "story", seed: 1 }).prompt).toMatch(/9:16/);
  });

  it("removes 'looking at camera' style posing from scene ideas", () => {
    const a = artDirection({ scene: "student confidently smiling at camera in class", category: "ACADEMIC", layout: "square", seed: 1 });
    expect(a.prompt).not.toMatch(/confidently|camera in class/);
  });

  it("names brand colours", () => {
    expect(colourName("#0B3D91")).toBe("navy blue");
    expect(colourName("#C8102E")).toBe("crimson red");
    expect(colourName("#F2A900")).toBe("saffron yellow");
  });
});

describe("provider wire formats (local fake servers, no real keys)", () => {
  it("Gemini sends a native JSON schema and repairs one invalid answer", async () => {
    geminiCalls = 0;
    const r = await geminiTextProvider.generate({ purpose: "t", system: "s", prompt: "p", schema: z.object({ headline: z.string() }) }, { apiKey: "gk", extra: { baseUrl: base } });
    expect(r.json).toEqual({ headline: "Raise a reader" });
    expect(r.model).toBe("gemini-3.5-flash-lite");
    expect(geminiCalls).toBe(2);
    const s = last("/models/gemini-3.5-flash-lite:generateContent");
    expect(s.headers["x-goog-api-key"]).toBe("gk");
    const body = JSON.parse(s.body.toString());
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.responseJsonSchema.properties.headline.type).toBe("string");
    expect(body.contents[0].parts[0].text).toMatch(/did not match the required JSON format/);
  });

  it("Cloudflare FLUX.2 sends multipart form data at ~1 MP and decodes the image", async () => {
    const r = await cloudflareImageProvider.generate({ purpose: "t", prompt: "a library", width: 1080, height: 1350, seed: 5 }, { apiKey: "tok", extra: { accountId: "acc", baseUrl: base } });
    expect(r.data.equals(png)).toBe(true);
    expect(r.model).toBe("@cf/black-forest-labs/flux-2-klein-9b");
    const s = last("/accounts/acc/ai/run/@cf/black-forest-labs/flux-2-klein-9b");
    expect(s.headers.authorization).toBe("Bearer tok");
    expect(String(s.headers["content-type"])).toMatch(/multipart\/form-data/);
    const body = s.body.toString();
    expect(body).toMatch(/name="prompt"[\s\S]*a library/);
    const w = Number(body.match(/name="width"\r\n\r\n(\d+)/)![1]), h = Number(body.match(/name="height"\r\n\r\n(\d+)/)![1]);
    expect(w % 16).toBe(0);
    expect(h % 16).toBe(0);
    expect(w * h).toBeGreaterThan(900_000);
    expect(w * h).toBeLessThan(1_200_000);
    expect(Math.abs(w / h - 0.8)).toBeLessThan(0.02);
  });

  it("Cloudflare FLUX.1 schnell sends JSON with 8 steps", async () => {
    await cloudflareImageProvider.generate({ purpose: "t", prompt: "p", width: 1080, height: 1920 }, { apiKey: "tok", model: "@cf/black-forest-labs/flux-1-schnell", extra: { accountId: "acc", baseUrl: base } });
    const s = last("/accounts/acc/ai/run/@cf/black-forest-labs/flux-1-schnell");
    expect(JSON.parse(s.body.toString())).toMatchObject({ prompt: "p", steps: 8 });
  });

  it("Azure Speech sends escaped SSML with an Indian voice and returns MP3", async () => {
    const r = await azureTtsProvider.synthesize({ purpose: "t", text: "Admissions <open> & welcome", language: "hi" }, { apiKey: "k1", extra: { region: "centralindia", baseUrl: base } });
    expect(r.mimeType).toBe("audio/mpeg");
    expect(r.costUsd).toBe(0);
    const s = last("/cognitiveservices/v1");
    expect(s.headers["ocp-apim-subscription-key"]).toBe("k1");
    expect(s.headers["content-type"]).toMatch(/application\/ssml\+xml/);
    expect(s.headers["x-microsoft-outputformat"]).toBe("audio-48khz-192kbitrate-mono-mp3");
    const ssml = s.body.toString();
    expect(ssml).toMatch(/hi-IN-SwaraNeural/);
    expect(ssml).toMatch(/Admissions &lt;open&gt; &amp; welcome/);
    await expect(azureTtsProvider.synthesize({ purpose: "t", text: "x", language: "en" }, { apiKey: "k1" })).rejects.toThrow(/region/i);
  });

  it("Pexels: picks a large-enough photo and an HD portrait video file, with attribution", async () => {
    const p = await pexelsProvider.search({ purpose: "t", query: "students reading", kind: "photo", orientation: "portrait" }, { apiKey: "pk", extra: { baseUrl: base } });
    expect(p.externalId).toBe("pexels:12"); // the 800×600 photo is skipped as too small
    expect(p.author).toBe("Asha K");
    expect(p.license).toMatch(/Pexels License/);
    expect(last("/v1/search").headers.authorization).toBe("pk");
    const v = await pexelsProvider.search({ purpose: "t", query: "students walking", kind: "video", orientation: "portrait", minDurationSec: 4 }, { apiKey: "pk", extra: { baseUrl: base } });
    expect(v.externalId).toBe("pexels:21");
    expect(seen.some((s) => s.url === "/file/v21-hd.mp4")).toBe(true);
    await expect(pexelsProvider.search({ purpose: "t", query: "students walking", kind: "video", orientation: "portrait", exclude: ["pexels:21"] }, { apiKey: "pk", extra: { baseUrl: base } })).rejects.toThrow(/No unused/);
  });

  it("Pixabay: uses key param, safesearch and downloads (no hotlinking)", async () => {
    const p = await pixabayProvider.search({ purpose: "t", query: "school library", kind: "photo", orientation: "portrait" }, { apiKey: "xk", extra: { baseUrl: base } });
    expect(p.externalId).toBe("pixabay:31");
    expect(p.data.equals(jpg)).toBe(true);
    const q = new URL(last("/api/?").url, "http://x").searchParams;
    expect(q.get("key")).toBe("xk");
    expect(q.get("safesearch")).toBe("true");
    const v = await pixabayProvider.search({ purpose: "t", query: "school kids", kind: "video", orientation: "portrait" }, { apiKey: "xk", extra: { baseUrl: base } });
    expect(v.externalId).toBe("pixabay:41");
    expect(v.data.equals(mp4)).toBe(true);
  });

  it("Pixabay: indianOnly drops results whose tags don't show an Indian setting", async () => {
    await expect(pixabayProvider.search({ purpose: "t", query: "school library", kind: "photo", orientation: "portrait", indianOnly: true }, { apiKey: "xk", extra: { baseUrl: base } })).rejects.toThrow(/No unused photo/);
  });
});

describe("creatives with stock media and AI images", () => {
  const calls: StockRequest[] = [];
  let n = 0;
  beforeAll(() => {
    providerOverrides.stock = {
      fakestock: {
        name: "fakestock",
        async search(req: StockRequest): Promise<StockResult> {
          calls.push(req);
          n++;
          const id = `pexels:${1000 + n}`;
          if (req.exclude?.includes(id)) throw new Error("dup");
          return req.kind === "video"
            ? { data: mp4, mimeType: "video/mp4", model: "fake", costUsd: 0, externalId: id, source: "pexels", author: "Clip Maker", sourceUrl: `https://www.pexels.com/video/${n}/`, license: "Pexels License (free for commercial use)", width: 720, height: 1280, durationSec: 3 }
            : { data: jpg, mimeType: "image/jpeg", model: "fake", costUsd: 0, externalId: id, source: "pexels", author: "Photo Maker", sourceUrl: `https://www.pexels.com/photo/${n}/`, license: "Pexels License (free for commercial use)", width: 1200, height: 1600 };
        },
      },
    };
  });
  afterAll(() => { delete providerOverrides.stock; delete providerOverrides.image; });

  const draft = (format: "IMAGE" | "REEL", category: "SCHOOL_LIFE" | "ACADEMIC" = "SCHOOL_LIFE") =>
    prisma.contentPost.create({ data: { title: "Draft", category, format, platforms: ["FACEBOOK", "INSTAGRAM"], status: "GENERATING", scheduledAt: new Date(Date.now() + 86400_000) } });

  it("without stock or AI keys, photo posts still use the built-in illustration", async () => {
    const p = await generatePost((await draft("IMAGE")).id);
    const media = await prisma.postMedia.findMany({ where: { postId: p.id }, include: { media: true } });
    const bg = media.find((m) => m.role === "background");
    expect(bg?.media.origin).toBe("RENDERED_CREATIVE");
  });

  it("uses a licensed stock photo first, records the licence and never re-uses it", async () => {
    const cfg = await prisma.aiProviderConfig.create({ data: { capability: "stock", provider: "fakestock", label: "Fake stock", priority: 0, isFree: true } });
    const p = await generatePost((await draft("IMAGE")).id);
    const media = await prisma.postMedia.findMany({ where: { postId: p.id }, include: { media: true } });
    const bg = media.find((m) => m.role === "background")!.media;
    expect(bg.origin).toBe("LICENSED_STOCK");
    expect(bg.licenseInfo).toMatch(/Pexels License.*Photo Maker.*pexels\.com\/photo/);
    expect(bg.tags).toEqual(expect.arrayContaining(["representative", "auto-stock"]));
    expect(bg.description).toMatch(/does not show this school's students/);
    expect(calls.at(-1)!.kind).toBe("photo");
    expect(calls.at(-1)!.query.length).toBeGreaterThan(3);
    // The next post must exclude the id that was just used.
    await generatePost((await draft("IMAGE")).id);
    const usedId = bg.tags.find((t) => t.startsWith("stock:"))!.slice(6);
    expect(calls.at(-1)!.exclude).toContain(usedId);
    // Auto-downloaded stock is not treated as an admin-approved school photo.
    const p3 = await generatePost((await draft("IMAGE")).id);
    const bg3 = (await prisma.postMedia.findMany({ where: { postId: p3.id, role: "background" }, include: { media: true } }))[0].media;
    expect(bg3.id).not.toBe(bg.id);
    await prisma.aiProviderConfig.update({ where: { id: cfg.id }, data: { enabled: false } });
  });

  it("ai_first uses the AI image provider with the art-directed prompt, then marks it", async () => {
    const prompts: { prompt: string; negativePrompt?: string }[] = [];
    providerOverrides.image = { fakeimg: { name: "fakeimg", async generate(req: { prompt: string; negativePrompt?: string }) { prompts.push(req); return { data: jpg, mimeType: "image/jpeg", model: "fake-flux", costUsd: 0 }; } } };
    const cfg = await prisma.aiProviderConfig.create({ data: { capability: "image", provider: "fakeimg", label: "Fake image", priority: 0, isFree: true } });
    await updateSettings({ visualSource: "ai_first" });
    const p = await generatePost((await draft("IMAGE", "ACADEMIC")).id);
    const bg = (await prisma.postMedia.findMany({ where: { postId: p.id, role: "background" }, include: { media: true } }))[0].media;
    expect(bg.origin).toBe("AI_GENERATED");
    expect(bg.aiModel).toBe("fake-flux");
    expect(prompts[0].prompt).toMatch(/Editorial documentary photograph/);
    expect(prompts[0].negativePrompt).toMatch(/watermarks/);
    await updateSettings({ visualSource: "stock_first" });
    await prisma.aiProviderConfig.update({ where: { id: cfg.id }, data: { enabled: false } });
    delete providerOverrides.image;
  });

  it("allowBuiltin:false skips the built-in illustration so the next source can be tried", async () => {
    await expect(ai.image({ purpose: "t", prompt: "x", width: 64, height: 64 }, { allowBuiltin: false })).rejects.toThrow();
    const r = await ai.image({ purpose: "t", prompt: "x", width: 64, height: 64 });
    expect(r.provider).toBe("local_render");
  });

  it("builds a Reel from stock footage with text overlays, voiceover timing and licence records", async () => {
    const cfg = await prisma.aiProviderConfig.create({ data: { capability: "stock", provider: "fakestock", label: "Fake stock 2", priority: 0, isFree: true } });
    const before = calls.length;
    const p = await generatePost((await draft("REEL")).id);
    const media = await prisma.postMedia.findMany({ where: { postId: p.id }, include: { media: true } });
    const sources = media.filter((m) => m.role === "source").map((m) => m.media);
    expect(sources.length).toBeGreaterThanOrEqual(2);
    expect(sources.every((m) => m.origin === "LICENSED_STOCK" && m.kind === "video" && /Clip Maker/.test(m.licenseInfo ?? ""))).toBe(true);
    expect(new Set(sources.map((m) => m.id)).size).toBe(sources.length); // no clip reused
    expect(calls.slice(before).every((c) => c.kind === "video" && c.orientation === "portrait")).toBe(true);
    const final = media.find((m) => m.role === "final")!.media;
    expect(final.mimeType).toBe("video/mp4");
    expect(final.description).toMatch(/licensed stock footage/);
    const { absPath } = await import("../src/lib/storage.js");
    const dur = await probeDuration(absPath(final.storageKey));
    expect(dur).toBeGreaterThan(8);
    expect(media.some((m) => m.role === "cover")).toBe(true);
    // Check a frame really is 1080×1920 (cropped from the 720×1280 clip).
    const meta = await sharp(await readFile(absPath(media.find((m) => m.role === "cover")!.media.storageKey))).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1920]);
    await prisma.aiProviderConfig.update({ where: { id: cfg.id }, data: { enabled: false } });
  }, 180_000);
});
