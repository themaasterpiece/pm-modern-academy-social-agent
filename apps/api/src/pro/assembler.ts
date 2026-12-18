import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { probeDuration, runFfmpeg } from "../creative/reel.js";
import type { WordTime } from "./voice.js";

/**
 * Local post-production at $0: subtitles, Reel assembly and Meta-spec encoding with FFmpeg, and carousel/photo
 * cards with sharp (SVG text over the picture), which is what draws every creative in this app.
 */

export const REEL_W = 1080, REEL_H = 1920, CARD_W = 1080, CARD_H = 1350;

// ── Subtitles (.ass, 2–4 word chunks inside the Reels safe zone) ──

export function chunkWords(words: WordTime[], maxWords = 4, maxGap = 0.6): WordTime[] {
  const out: WordTime[] = [];
  let cur: WordTime[] = [];
  const flush = () => { if (cur.length) out.push({ text: cur.map((w) => w.text).join(" "), start: cur[0].start, end: cur[cur.length - 1].end }); cur = []; };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (cur.length && (cur.length >= maxWords || w.start - prev.end > maxGap || (cur.length >= 2 && /[.,!?;:।]$/.test(prev.text)))) flush();
    cur.push(w);
  }
  flush();
  // Keep each chunk on screen until the next one starts (no flicker), at least 0.35 s.
  return out.map((c, i) => ({ ...c, end: Math.max(c.start + 0.35, out[i + 1] ? Math.min(out[i + 1].start, c.end + 0.4) : c.end + 0.3) }));
}

const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), sec = Math.floor((cs % 6000) / 100), c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
};
const assColour = (hex: string) => { const h = hex.replace("#", "").padEnd(6, "0"); return `&H00${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase(); };

/** ASS file: bold white words with a brand-colour outline box, centred, MarginV 440 on 1080×1920. */
export function buildAss(words: WordTime[], opts: { highlight?: string; font?: string; marginV?: number } = {}): string {
  const chunks = chunkWords(words);
  const font = opts.font ?? "Noto Sans";
  const style = `Style: Pro,${font},78,&H00FFFFFF,&H00FFFFFF,${assColour("#000000")},&H96000000,-1,0,0,0,100,100,0,0,1,6,2,2,80,80,${opts.marginV ?? 440},1`;
  const esc = (t: string) => t.replace(/[{}\\]/g, "").replace(/\n/g, " ");
  const hi = opts.highlight ? assColour(opts.highlight) : "&H0000D7FF";
  const lines = chunks.map((c) => {
    // The last word of each chunk is highlighted in the brand colour for rhythm.
    const parts = esc(c.text).split(" ");
    const last = parts.pop();
    const text = parts.length ? `${parts.join(" ")} {\\c${hi}&}${last}` : `{\\c${hi}&}${last}`;
    return `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Pro,,0,0,0,,{\\fad(60,60)}${text}`;
  });
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${REEL_W}\nPlayResY: ${REEL_H}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n${style}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${lines.join("\n")}\n`;
}

// ── Reel assembly ──

export type ReelPart = { kind: "video"; data: Buffer; durationSec: number } | { kind: "image"; data: Buffer; durationSec: number };

export interface ReelAssembly {
  parts: ReelPart[];
  voice?: Buffer;
  /** Use the first video's own audio as the voice (avatar Reels are already lip-synced). */
  voiceFromVideo?: boolean;
  music?: Buffer;
  musicVolume?: number;
  logo?: Buffer;
  subtitles?: string; // .ass content
  minDurationSec?: number;
}

/**
 * Builds the final Reel. Each part becomes its own 1080×1920 30 fps segment (one decoder at a time, so the NAS never
 * runs out of memory), segments are joined by stream copy, then one pass mixes voice + ducked music, adds the logo
 * and burns the subtitles, encoding to Meta's Reels spec: H.264 High yuv420p 30 fps, AAC 128 kb/s 44.1 kHz stereo.
 */
export async function assembleReel(a: ReelAssembly): Promise<{ data: Buffer; durationSec: number }> {
  if (!a.parts.length) throw new Error("Nothing to assemble");
  const dir = await mkdtemp(path.join(tmpdir(), "proreel-"));
  try {
    const enc = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30", "-video_track_timescale", "15360"];
    const segments: string[] = [];
    let voicePath: string | undefined;
    for (let i = 0; i < a.parts.length; i++) {
      const p = a.parts[i];
      const d = p.durationSec.toFixed(3);
      const seg = path.join(dir, `s${i}.mp4`);
      const fade = a.parts.length > 1 ? `,fade=t=in:st=0:d=0.2${i < a.parts.length - 1 ? `,fade=t=out:st=${Math.max(0, p.durationSec - 0.2).toFixed(3)}:d=0.2` : ""}` : "";
      if (p.kind === "video") {
        const src = path.join(dir, `v${i}.mp4`);
        await writeFile(src, p.data);
        if (i === 0 && a.voiceFromVideo) voicePath = src;
        // Shorter clips hold their last frame (tpad) instead of looping.
        await runFfmpeg(["-i", src, "-filter_complex", `[0:v]fps=30,scale=${REEL_W}:${REEL_H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${REEL_W}:${REEL_H},setsar=1,tpad=stop_mode=clone:stop_duration=${d},trim=0:${d},setpts=PTS-STARTPTS${fade},format=yuv420p[v]`, "-map", "[v]", ...enc, "-t", d, seg]);
      } else {
        const f = path.join(dir, `f${i}.jpg`);
        await writeFile(f, await sharp(p.data).resize(REEL_W, REEL_H, { fit: "cover" }).jpeg({ quality: 92 }).toBuffer());
        // Ken Burns: alternate slow zoom-in / zoom-out with a gentle drift.
        const frames = Math.round(p.durationSec * 30);
        const z = i % 2 === 0 ? `1.0+0.12*on/${frames}` : `1.12-0.12*on/${frames}`;
        const x = i % 3 === 0 ? "iw/2-(iw/zoom/2)" : i % 3 === 1 ? `(iw-iw/zoom)*on/${frames}` : `(iw-iw/zoom)*(1-on/${frames})`;
        await runFfmpeg(["-framerate", "30", "-loop", "1", "-t", d, "-i", f, "-filter_complex", `[0:v]scale=${Math.round(REEL_W * 1.25)}:${Math.round(REEL_H * 1.25)},zoompan=z='${z}':x='${x}':y='ih/2-(ih/zoom/2)':d=1:s=${REEL_W}x${REEL_H}:fps=30,setsar=1${fade},format=yuv420p[v]`, "-map", "[v]", ...enc, "-t", d, seg]);
      }
      segments.push(seg);
    }
    const list = path.join(dir, "list.txt");
    await writeFile(list, segments.map((s) => `file '${s}'`).join("\n") + "\n");
    const joined = path.join(dir, "joined.mp4");
    await runFfmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined]);
    const videoLen = await probeDuration(joined);

    // Final pass.
    const inputs: string[] = ["-i", joined];
    let idx = 1;
    let voiceIdx = -1, musicIdx = -1, logoIdx = -1;
    if (!voicePath && a.voice?.length) { voicePath = path.join(dir, "voice.bin"); await writeFile(voicePath, a.voice); }
    if (voicePath) { inputs.push("-i", voicePath); voiceIdx = idx++; }
    if (a.music?.length) { const m = path.join(dir, "music.bin"); await writeFile(m, a.music); inputs.push("-stream_loop", "-1", "-i", m); musicIdx = idx++; }
    if (a.logo?.length) {
      const l = path.join(dir, "logo.png");
      await writeFile(l, await sharp(a.logo).resize(150, 150, { fit: "inside" }).ensureAlpha().png().toBuffer());
      inputs.push("-i", l); logoIdx = idx++;
    }
    const voiceLen = voicePath ? await probeDuration(voicePath).catch(() => 0) : 0;
    const total = Math.min(90, Math.max(3, a.minDurationSec ?? 0, videoLen, voiceLen + 0.6));
    const T = total.toFixed(3);
    const f: string[] = [];
    // Video: hold the last frame if the voice runs longer, then logo and subtitles.
    let v = `[0:v]tpad=stop_mode=clone:stop_duration=${Math.max(0, total - videoLen + 0.1).toFixed(3)},trim=0:${T},setpts=PTS-STARTPTS[v0]`;
    let vl = "v0";
    if (logoIdx >= 0) { v += `;[${logoIdx}:v]format=rgba,colorchannelmixer=aa=0.85[lg];[${vl}][lg]overlay=W-w-48:60[v1]`; vl = "v1"; }
    if (a.subtitles) {
      const ass = path.join(dir, "subs.ass");
      await writeFile(ass, a.subtitles);
      v += `;[${vl}]ass=${ass.replace(/:/g, "\\:")}[v2]`; vl = "v2";
    }
    v += `;[${vl}]format=yuv420p[vout]`;
    f.push(v);
    // Audio: voice at full level; music looped, low, and ducked under speech (sidechain compression).
    const fmt = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";
    if (voiceIdx >= 0 && musicIdx >= 0) {
      f.push(`[${voiceIdx}:a]${fmt},apad,atrim=0:${T},asplit=2[vo][sc]`);
      f.push(`[${musicIdx}:a]${fmt},volume=${(a.musicVolume ?? 0.18).toFixed(2)},atrim=0:${T},afade=t=out:st=${Math.max(0, total - 1.2).toFixed(3)}:d=1.2[mu]`);
      f.push(`[mu][sc]sidechaincompress=threshold=0.03:ratio=8:attack=15:release=350[duck]`);
      f.push(`[vo][duck]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[aout]`);
    } else if (voiceIdx >= 0) {
      f.push(`[${voiceIdx}:a]${fmt},apad,atrim=0:${T}[aout]`);
    } else if (musicIdx >= 0) {
      f.push(`[${musicIdx}:a]${fmt},volume=${Math.min(1, (a.musicVolume ?? 0.18) * 3).toFixed(2)},atrim=0:${T},afade=t=out:st=${Math.max(0, total - 1.2).toFixed(3)}:d=1.2[aout]`);
    } else {
      inputs.push("-f", "lavfi", "-t", T, "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
      f.push(`[${idx}:a]anull[aout]`);
    }
    const out = path.join(dir, "out.mp4");
    await runFfmpeg([
      ...inputs, "-filter_complex", f.join(";"), "-map", "[vout]", "-map", "[aout]",
      "-c:v", "libx264", "-profile:v", "high", "-level", "4.1", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30", "-g", "60",
      "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2", "-movflags", "+faststart", "-t", T, out,
    ], 20 * 60_000);
    return { data: await readFile(out), durationSec: await probeDuration(out) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ── Carousel and photo cards ──

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function wrap(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; } else cur = `${cur} ${w}`.trim();
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) { const kept = lines.slice(0, maxLines); kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S*$/, "") + "…"; return kept; }
  return lines;
}

export interface CardInput {
  image: Buffer;
  headline: string;
  subtext?: string;
  index?: number; // 1-based
  total?: number;
  brand: { primary: string; secondary: string; accent: string; font?: string };
  logo?: Buffer;
  footer?: string;
}

/** A 1080×1350 card: photo, bottom gradient scrim, headline + subtext, slide badge, logo; sRGB JPEG quality 92. */
export async function renderCard(c: CardInput): Promise<Buffer> {
  const W = CARD_W, H = CARD_H;
  const font = c.brand.font ?? "'Noto Sans', 'Noto Sans Devanagari', sans-serif";
  const hl = wrap(c.headline, 20, 3);
  const st = c.subtext ? wrap(c.subtext, 40, 3) : [];
  const hSize = hl.length > 2 ? 72 : 84;
  const lineH = hSize * 1.12;
  const bottom = H - 120 - (c.footer ? 30 : 0);
  const stTop = bottom - st.length * 46;
  const hTop = stTop - 24 - hl.length * lineH;
  const badge = c.total && c.total > 1 && c.index ? `<g><rect x="${W - 150}" y="48" width="104" height="56" rx="28" fill="rgba(0,0,0,0.55)"/><text x="${W - 98}" y="86" font-family="${font}" font-size="30" font-weight="700" fill="#fff" text-anchor="middle">${c.index}/${c.total}</text></g>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.45" stop-color="#000" stop-opacity="0.15"/><stop offset="1" stop-color="${c.brand.primary}" stop-opacity="0.92"/></linearGradient>
  <linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.35"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>
  <rect x="0" y="0" width="${W}" height="200" fill="url(#t)"/>
  <rect x="0" y="${Math.round(H * 0.38)}" width="${W}" height="${Math.round(H * 0.62)}" fill="url(#s)"/>
  <rect x="64" y="${Math.round(hTop - 34)}" width="110" height="10" rx="5" fill="${c.brand.secondary}"/>
  ${hl.map((l, i) => `<text x="64" y="${Math.round(hTop + (i + 1) * lineH - 14)}" font-family="${font}" font-size="${hSize}" font-weight="800" fill="#fff">${xml(l)}</text>`).join("\n  ")}
  ${st.map((l, i) => `<text x="64" y="${Math.round(stTop + 24 + (i + 1) * 46 - 10)}" font-family="${font}" font-size="36" font-weight="500" fill="#fff" fill-opacity="0.92">${xml(l)}</text>`).join("\n  ")}
  ${c.footer ? `<text x="64" y="${H - 64}" font-family="${font}" font-size="30" font-weight="600" fill="${c.brand.secondary}">${xml(c.footer)}</text>` : ""}
  ${badge}
</svg>`;
  const layers: OverlayOptions[] = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (c.logo) {
    const logo = await sharp(c.logo).resize(140, 140, { fit: "inside" }).png().toBuffer();
    layers.push({ input: logo, top: 44, left: 56 });
  }
  return sharp(c.image).rotate().resize(W, H, { fit: "cover", position: "attention" }).composite(layers).toColourspace("srgb").jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
}
