import sharp from "sharp";
import { createHash } from "node:crypto";

/**
 * Removes a solid (usually white) background from a logo so it sits cleanly on photos and colour panels.
 * The background colour is taken from the image corners and removed by flood fill from the edges, so white
 * shapes *inside* the logo (letters, emblems) are kept. Edge pixels get partial transparency for smooth
 * anti-aliasing, and the result is trimmed to the logo itself. Logos that already have transparent corners are
 * only trimmed.
 */
const cache = new Map<string, { data: Buffer; aspect: number }>();

export async function cleanLogo(input: Buffer): Promise<{ data: Buffer; aspect: number }> {
  const key = createHash("sha1").update(input).digest("hex");
  const hit = cache.get(key);
  if (hit) return hit;

  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const px = (x: number, y: number) => (y * w + x) * 4;

  const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
  const opaqueCorners = corners.filter((i) => data[i + 3] > 200);
  if (opaqueCorners.length >= 3) {
    const bg = [0, 1, 2].map((c) => opaqueCorners.reduce((s, i) => s + data[i + c], 0) / opaqueCorners.length);
    const dist = (i: number) => Math.max(Math.abs(data[i] - bg[0]), Math.abs(data[i + 1] - bg[1]), Math.abs(data[i + 2] - bg[2]));
    const CORE = 28, EDGE = 90;
    const seen = new Uint8Array(w * h);
    const stack: number[] = [];
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    while (stack.length) {
      const p = stack.pop()!;
      if (seen[p]) continue;
      seen[p] = 1;
      const i = p * 4;
      const d = dist(i);
      if (d <= CORE) {
        data[i + 3] = 0;
        const x = p % w, y = (p - x) / w;
        if (x > 0) stack.push(p - 1);
        if (x < w - 1) stack.push(p + 1);
        if (y > 0) stack.push(p - w);
        if (y < h - 1) stack.push(p + w);
      } else if (d < EDGE) {
        // Anti-aliased border between background and logo: fade, don't spread further.
        data[i + 3] = Math.min(data[i + 3], Math.round(((d - CORE) / (EDGE - CORE)) * 255));
      }
    }
  }
  const out = await sharp(data, { raw: { width: w, height: h, channels: 4 } }).trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true })
    .catch(async () => sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer({ resolveWithObject: true }));
  const result = { data: out.data, aspect: out.info.width / out.info.height };
  cache.set(key, result);
  if (cache.size > 20) cache.delete(cache.keys().next().value!);
  return result;
}
