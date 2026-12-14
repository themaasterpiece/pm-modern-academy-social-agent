import { httpJson, httpRaw } from "../http.js";
import { ProviderError, type ProviderContext, type StockProvider, type StockRequest, type StockResult } from "../types.js";

/**
 * Licensed stock media. Both licences allow free commercial use without permission; we still store and show
 * the photographer and source on every asset. Stock media is always tagged "representative", never presented
 * as PM Modern Academy students, staff or events.
 */

const MAX_DOWNLOAD = 60 * 1024 * 1024;

/** Pixabay asks API users to cache search results for 24 hours. */
const cache = new Map<string, { at: number; data: unknown }>();
async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.data as T;
  const data = await load();
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return data;
}

async function download(provider: string, url: string): Promise<{ data: Buffer; mimeType: string }> {
  const res = await httpRaw(provider, url, { timeoutMs: 180_000 });
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_DOWNLOAD) throw new ProviderError(provider, `File too large (${Math.round(len / 1e6)} MB)`, false);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_DOWNLOAD) throw new ProviderError(provider, "File too large", false);
  return { data, mimeType: res.headers.get("content-type")?.split(";")[0] || "application/octet-stream" };
}

/**
 * Indian-context filter. Stock libraries return many non-Indian results even for "indian school" (East Asian
 * students, ballet, snow…), so with indianOnly we keep a result only when its tags/description mention India
 * and nothing in them points to another country or setting.
 */
const INDIAN = /\b(india|indian|hindu|hindi|desi|bihar|bihari|patna|gaya|delhi|mumbai|kolkata|varanasi|banaras|lucknow|jaipur|rajasthan|kerala|punjab|bengal|gujarat|odisha|assam|saree|sari|kurta|salwar|dupatta|rangoli|diwali|deepavali|holi|diya|chhath|bindi|turban|ganga|ganges)\b/i;
const NOT_INDIAN = /\b(chin(a|ese)|japan(ese)?|korea(n)?|vietnam(ese)?|thai(land)?|philippin\w*|indonesia\w*|malaysia\w*|east asian|ballet|ballerina|christmas|santa|snow|winter coat|african|africa|europe(an)?|america(n)?|caucasian|hijab|mosque|church)\b/i;
const NOT_PHOTO = /\b(digital art|illustration|animation|animated|3d|render(ing)?|cartoon|vector|ai generated|generative|anime|clipart|statue|deity|god|goddess|mythology|flag)\b/i;
const STOP = new Set(["indian", "india", "the", "and", "with", "for", "of", "a", "in"]);

/**
 * True when tags/description show an Indian setting, real photography (not digital art, deities or flags),
 * and — when a query is given — at least one of the query's subject words (so "indian children dance" can't
 * return an Indian flag). Words are compared by stem: "children" matches "child", "playing" matches "play".
 */
export function looksIndian(text: string | undefined, query?: string): boolean {
  if (!text) return false;
  if (!INDIAN.test(text) || NOT_INDIAN.test(text) || NOT_PHOTO.test(text)) return false;
  if (!query) return true;
  const tagWords = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const stems = query.toLowerCase().split(/[^a-z]+/).filter((w) => w && !STOP.has(w)).map((w) => w.slice(0, Math.max(4, w.length - 3)));
  return !stems.length || stems.some((st) => tagWords.some((t) => t.startsWith(st)));
}
/** Pexels has no tags on videos; the page URL slug ("/video/indian-girl-writing-123/") carries the title. */
function slug(url: string): string {
  return url.replace(/^https?:\/\/[^/]+\//, "").replace(/[-/_]+/g, " ");
}

/** Seeded pick among the best few candidates, so posts don't all get the top result. */
function pick<T>(items: T[], seed = 0, pool = 6): T | undefined {
  if (!items.length) return undefined;
  const n = Math.min(pool, items.length);
  return items[Math.abs(seed) % n];
}

interface PexelsPhoto { id: number; width: number; height: number; url: string; alt?: string; photographer: string; src: { original: string; large2x: string; portrait: string } }
interface PexelsVideo { id: number; width: number; height: number; url: string; duration: number; user: { name: string }; video_files: { id: number; quality: string | null; file_type: string; width: number | null; height: number | null; link: string }[] }

export const pexelsProvider: StockProvider = {
  name: "pexels",
  async search(req: StockRequest, ctx: ProviderContext): Promise<StockResult> {
    if (!ctx.apiKey) throw new ProviderError("pexels", "API key not configured", false);
    const base = (ctx.extra?.baseUrl as string) || "https://api.pexels.com";
    const headers = { authorization: ctx.apiKey };
    const exclude = new Set(req.exclude ?? []);
    const q = new URLSearchParams({ query: req.query, orientation: req.orientation, per_page: "40", locale: "en-US" });
    if (req.kind === "photo") {
      q.set("size", "large");
      const r = await cached(`pexels:p:${q}`, () => httpJson<{ photos: PexelsPhoto[] }>("pexels", `${base}/v1/search?${q}`, { headers }));
      const photo = pick(r.photos.filter((p) => !exclude.has(`pexels:${p.id}`) && Math.min(p.width, p.height) >= 1080 && (!req.indianOnly || looksIndian(`${p.alt ?? ""} ${slug(p.url)}`, req.query))), req.seed);
      if (!photo) throw new ProviderError("pexels", `No unused photo for "${req.query}"`, false);
      const file = await download("pexels", photo.src.large2x || photo.src.original);
      return { ...file, model: "pexels-photo", costUsd: 0, externalId: `pexels:${photo.id}`, source: "pexels", author: photo.photographer, sourceUrl: photo.url, license: "Pexels License (free for commercial use)", width: photo.width, height: photo.height };
    }
    q.set("size", "medium");
    const r = await cached(`pexels:v:${q}`, () => httpJson<{ videos: PexelsVideo[] }>("pexels", `${base}/videos/search?${q}`, { headers }));
    const want = req.orientation === "portrait";
    const usable = r.videos
      .filter((v) => !exclude.has(`pexels:${v.id}`) && v.duration >= (req.minDurationSec ?? 3) && v.duration <= 90 && (!req.indianOnly || looksIndian(slug(v.url), req.query)))
      .map((v) => {
        const files = v.video_files.filter((f) => f.file_type === "video/mp4" && f.width && f.height && (want ? f.height! > f.width! : true) && Math.min(f.width!, f.height!) >= 720);
        // Smallest file that is still at least 1080 on the short side (or the largest available below that).
        files.sort((a, b) => (Math.min(a.width!, a.height!) >= 1080 ? 0 : 1) - (Math.min(b.width!, b.height!) >= 1080 ? 0 : 1) || a.width! * a.height! - b.width! * b.height!);
        return { v, f: files.find((f) => Math.min(f.width!, f.height!) >= 1080 && Math.max(f.width!, f.height!) <= 2160) ?? files[0] };
      })
      .filter((x) => x.f);
    const hit = pick(usable, req.seed);
    if (!hit) throw new ProviderError("pexels", `No unused video for "${req.query}"`, false);
    const file = await download("pexels", hit.f!.link);
    return { ...file, mimeType: "video/mp4", model: "pexels-video", costUsd: 0, externalId: `pexels:${hit.v.id}`, source: "pexels", author: hit.v.user.name, sourceUrl: hit.v.url, license: "Pexels License (free for commercial use)", width: hit.f!.width!, height: hit.f!.height!, durationSec: hit.v.duration };
  },
};

interface PixabayImage { id: number; pageURL: string; tags?: string; user: string; largeImageURL: string; imageWidth: number; imageHeight: number }
interface PixabayVideo { id: number; pageURL: string; tags?: string; user: string; duration: number; videos: Record<"large" | "medium" | "small" | "tiny", { url: string; width: number; height: number; size: number }> }

export const pixabayProvider: StockProvider = {
  name: "pixabay",
  async search(req: StockRequest, ctx: ProviderContext): Promise<StockResult> {
    if (!ctx.apiKey) throw new ProviderError("pixabay", "API key not configured", false);
    const base = (ctx.extra?.baseUrl as string) || "https://pixabay.com";
    const exclude = new Set(req.exclude ?? []);
    const q = new URLSearchParams({ key: ctx.apiKey, q: req.query.slice(0, 100), safesearch: "true", per_page: "50", order: "popular" });
    if (req.kind === "photo") {
      q.set("image_type", "photo");
      q.set("orientation", req.orientation === "portrait" ? "vertical" : req.orientation === "landscape" ? "horizontal" : "all");
      q.set("min_width", "1080");
      const r = await cached(`pixabay:p:${q}`, () => httpJson<{ hits: PixabayImage[] }>("pixabay", `${base}/api/?${q}`));
      const img = pick(r.hits.filter((h) => !exclude.has(`pixabay:${h.id}`) && (!req.indianOnly || looksIndian(`${h.tags ?? ""} ${slug(h.pageURL)}`, req.query))), req.seed);
      if (!img) throw new ProviderError("pixabay", `No unused photo for "${req.query}"`, false);
      const file = await download("pixabay", img.largeImageURL);
      return { ...file, model: "pixabay-photo", costUsd: 0, externalId: `pixabay:${img.id}`, source: "pixabay", author: img.user, sourceUrl: img.pageURL, license: "Pixabay Content License (free for commercial use)", width: img.imageWidth, height: img.imageHeight };
    }
    const r = await cached(`pixabay:v:${q}`, () => httpJson<{ hits: PixabayVideo[] }>("pixabay", `${base}/api/videos/?${q}`));
    const usable = r.hits
      .filter((h) => !exclude.has(`pixabay:${h.id}`) && h.duration >= (req.minDurationSec ?? 3) && h.duration <= 90 && (!req.indianOnly || looksIndian(`${h.tags ?? ""} ${slug(h.pageURL)}`, req.query)))
      .map((h) => {
        const portrait = (["large", "medium"] as const).map((k) => h.videos[k]).find((v) => v?.url && v.height > v.width && v.width >= 720);
        // Landscape clips are centre-cropped to 9:16, so they need 4K to stay sharp.
        const big = h.videos.large?.url && h.videos.large.height >= 2000 ? h.videos.large : undefined;
        return { h, f: req.orientation === "portrait" ? portrait ?? big : h.videos.medium?.url ? h.videos.medium : big };
      })
      .filter((x) => x.f && x.f.size <= MAX_DOWNLOAD);
    const hit = pick(usable, req.seed);
    if (!hit) throw new ProviderError("pixabay", `No unused video for "${req.query}"`, false);
    const file = await download("pixabay", hit.f!.url);
    return { ...file, mimeType: "video/mp4", model: "pixabay-video", costUsd: 0, externalId: `pixabay:${hit.h.id}`, source: "pixabay", author: hit.h.user, sourceUrl: hit.h.pageURL, license: "Pixabay Content License (free for commercial use)", width: hit.f!.width, height: hit.f!.height, durationSec: hit.h.duration };
  },
};
