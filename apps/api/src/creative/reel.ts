import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { setPriority, tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { renderIllustration } from "./illustration.js";
import type { BinaryResult, VideoProvider, VideoRequest } from "../ai/types.js";

/**
 * FFmpeg is the heaviest thing this app runs, and it shares a small NAS with other services. Every call is
 * capped to FFMPEG_THREADS threads (default 2) and runs at a lower CPU priority, so a render slows down
 * instead of starving the database, Redis or the rest of the NAS.
 */
const FFMPEG_THREADS = String(Math.max(1, Number(process.env.FFMPEG_THREADS) || 2));

export function runFfmpeg(args: string[], timeoutMs = 10 * 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const out = args[args.length - 1];
    const full = [
      "-hide_banner", "-loglevel", "error", "-y",
      "-filter_threads", FFMPEG_THREADS, "-filter_complex_threads", FFMPEG_THREADS,
      // Decoder threads are per input: cap each one too, or N inputs each start their own thread pool.
      ...args.slice(0, -1).flatMap((a) => (a === "-i" ? ["-threads", "1", a] : [a])), "-threads", FFMPEG_THREADS, out,
    ];
    const p = spawn(process.env.FFMPEG_PATH ?? "ffmpeg", full);
    if (p.pid) try { setPriority(p.pid, 10); } catch { /* not allowed here: run at normal priority */ }
    let stderr = "";
    p.stderr.on("data", (d) => (stderr = (stderr + d.toString()).slice(-4000)));
    const timer = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", (code, signal) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code ?? signal}${signal === "SIGKILL" ? " (killed: out of memory or timed out)" : ""}: ${stderr.slice(-800)}`));
    });
  });
}

export function probeDuration(file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.FFPROBE_PATH ?? "ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", (code) => (code === 0 ? resolve(parseFloat(out)) : reject(new Error("ffprobe failed"))));
    p.on("error", reject);
  });
}

export interface ReelInput {
  /** Rendered frames, ideally 1080×1920 JPEG. */
  frames: Buffer[];
  /** Seconds per frame (same length as frames). */
  durations: number[];
  /** Optional voiceover / licensed music (mp3/wav). */
  audio?: Buffer;
  width?: number;
  height?: number;
  fps?: number;
  transition?: number;
}

/**
 * Builds an Instagram/Facebook-compliant Reel: H.264 High, yuv420p, 30 fps, AAC 48 kHz stereo, faststart.
 * Each frame gets a slow Ken Burns zoom; frames are joined with cross-fades.
 */
export async function renderReel(input: ReelInput): Promise<{ data: Buffer; durationSec: number }> {
  const W = input.width ?? 1080, H = input.height ?? 1920, fps = input.fps ?? 30, T = input.transition ?? 0.5;
  if (!input.frames.length || input.frames.length !== input.durations.length) throw new Error("frames/durations mismatch");
  const dir = await mkdtemp(path.join(tmpdir(), "reel-"));
  try {
    const args: string[] = [];
    for (let i = 0; i < input.frames.length; i++) {
      const f = path.join(dir, `f${i}.jpg`);
      await writeFile(f, await sharp(input.frames[i]).resize(W, H, { fit: "cover" }).jpeg({ quality: 92 }).toBuffer());
      args.push("-framerate", String(fps), "-loop", "1", "-t", String(input.durations[i]), "-i", f);
    }
    const n = input.frames.length;
    let audioIndex = n;
    if (input.audio && input.audio.length) {
      const a = path.join(dir, "audio.bin");
      await writeFile(a, input.audio);
      args.push("-i", a);
    } else {
      args.push("-f", "lavfi", "-t", "600", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    }
    const filters: string[] = [];
    for (let i = 0; i < n; i++) {
      const dir2 = i % 2 === 0 ? "1.0+0.0010*on" : "1.10-0.0010*on";
      filters.push(`[${i}:v]scale=${Math.round(W * 1.12)}:${Math.round(H * 1.12)},zoompan=z='${dir2}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${fps},setsar=1,format=yuv420p[v${i}]`);
    }
    let last = "v0";
    let offset = input.durations[0];
    for (let i = 1; i < n; i++) {
      offset -= T;
      filters.push(`[${last}][v${i}]xfade=transition=fade:duration=${T}:offset=${offset.toFixed(3)}[x${i}]`);
      last = `x${i}`;
      offset += input.durations[i];
    }
    const total = input.durations.reduce((a, b) => a + b, 0) - T * (n - 1);
    filters.push(`[${audioIndex}:a]aresample=48000,apad,atrim=0:${total.toFixed(3)},aformat=channel_layouts=stereo[aout]`);
    const out = path.join(dir, "out.mp4");
    await runFfmpeg([
      ...args, "-filter_complex", filters.join(";"), "-map", `[${last}]`, "-map", "[aout]",
      "-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", String(fps),
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", "-t", total.toFixed(3), out,
    ]);
    return { data: await readFile(out), durationSec: await probeDuration(out) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Extract a cover frame (JPEG) from a video. */
export async function videoCover(video: Buffer, atSec = 0.5): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "cover-"));
  try {
    const inp = path.join(dir, "in.mp4"), out = path.join(dir, "cover.jpg");
    await writeFile(inp, video);
    await runFfmpeg(["-ss", String(atSec), "-i", inp, "-frames:v", "1", "-q:v", "3", out]);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Built-in free video provider: image-to-video (motion) or text-to-video via brand illustration. */
export const localFfmpegVideoProvider: VideoProvider = {
  name: "local_ffmpeg",
  async generate(req: VideoRequest): Promise<BinaryResult> {
    const seed = [...req.prompt].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 11);
    const frame = req.image ?? (await renderIllustration({ width: req.width, height: req.height, brand: { primary: "#0B3D91", secondary: "#F2A900", accent: "#C8102E" }, seed, theme: req.prompt }));
    const { data } = await renderReel({ frames: [frame], durations: [req.durationSec], width: req.width, height: req.height });
    return { data, mimeType: "video/mp4", model: "ffmpeg-kenburns-v1", costUsd: 0 };
  },
};

export type ReelClip =
  /** Licensed stock footage, cropped to 9:16, with a transparent text/brand overlay (PNG, same size as the reel). */
  | { kind: "video"; video: Buffer; overlay: Buffer; durationSec: number }
  /** A finished still frame (text already drawn) that gets a slow Ken Burns move. */
  | { kind: "still"; frame: Buffer; durationSec: number };

/**
 * Builds a Reel from real footage and/or stills: each clip is scaled and centre-cropped to 9:16, trimmed (or
 * looped if it is too short), given a light, consistent grade, overlaid with brand text, and joined with
 * short dips to black. Same output spec as renderReel (H.264 High, yuv420p, 30 fps, AAC 48 kHz, faststart).
 */
export async function renderClipReel(input: { clips: ReelClip[]; audio?: Buffer; width?: number; height?: number; fps?: number; transition?: number }): Promise<{ data: Buffer; durationSec: number }> {
  const W = input.width ?? 1080, H = input.height ?? 1920, fps = input.fps ?? 30, T = input.transition ?? 0.5;
  const clips = input.clips;
  if (!clips.length) throw new Error("no clips");
  const dir = await mkdtemp(path.join(tmpdir(), "clipreel-"));
  try {
    // Pass 1: render each clip on its own into a final-quality 9:16 segment with a short dip-to-black at the
    // joins. Only one source video (possibly 4K) is decoded at a time, which keeps peak memory low.
    const segments: string[] = [];
    const F = Math.min(T / 2, 0.3);
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      const d = c.durationSec.toFixed(3);
      const fades = [i > 0 ? `fade=t=in:st=0:d=${F}` : "", i < clips.length - 1 ? `fade=t=out:st=${(c.durationSec - F).toFixed(3)}:d=${F}` : ""].filter(Boolean);
      const tail = fades.length ? `,${fades.join(",")}` : "";
      const seg = path.join(dir, `s${i}.mp4`);
      const enc = ["-an", "-sn", "-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", String(fps), "-video_track_timescale", "15360", "-t", d, seg];
      if (c.kind === "video") {
        const v = path.join(dir, `c${i}.mp4`), o = path.join(dir, `o${i}.png`);
        await writeFile(v, c.video);
        await writeFile(o, await sharp(c.overlay).resize(W, H, { fit: "fill" }).png().toBuffer());
        await runFfmpeg([
          "-stream_loop", "-1", "-t", d, "-i", v, "-loop", "1", "-framerate", String(fps), "-t", d, "-i", o,
          "-filter_complex",
          `[0:v]fps=${fps},scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1,` +
          `eq=contrast=1.04:saturation=0.94:brightness=-0.01,trim=0:${d},setpts=PTS-STARTPTS[b];` +
          `[b][1:v]overlay=0:0:format=auto,format=yuv420p,setsar=1${tail}[v]`,
          "-map", "[v]", ...enc,
        ]);
        await rm(v, { force: true });
      } else {
        const f = path.join(dir, `f${i}.jpg`);
        await writeFile(f, await sharp(c.frame).resize(W, H, { fit: "cover" }).jpeg({ quality: 92 }).toBuffer());
        const zi = i % 2 === 0 ? "1.0+0.0010*on" : "1.10-0.0010*on";
        await runFfmpeg([
          "-framerate", String(fps), "-loop", "1", "-t", d, "-i", f,
          "-filter_complex",
          `[0:v]scale=${Math.round(W * 1.12)}:${Math.round(H * 1.12)},zoompan=z='${zi}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${fps},setsar=1,format=yuv420p${tail}[v]`,
          "-map", "[v]", ...enc,
        ]);
      }
      segments.push(seg);
    }

    // Pass 2: join the segments without re-encoding (concat demuxer + stream copy) and add the soundtrack.
    // Cross-fading every segment in one filter graph decodes them all at once, and was OOM-killed on the
    // NAS once Reels grew to 7+ scenes.
    const list = path.join(dir, "list.txt");
    await writeFile(list, segments.map((s) => `file '${s}'`).join("\n") + "\n");
    const total = clips.reduce((a, c) => a + c.durationSec, 0);
    const args: string[] = ["-f", "concat", "-safe", "0", "-i", list];
    if (input.audio && input.audio.length) {
      const a = path.join(dir, "audio.bin");
      await writeFile(a, input.audio);
      args.push("-i", a);
    } else {
      args.push("-f", "lavfi", "-t", "600", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    }
    const out = path.join(dir, "out.mp4");
    await runFfmpeg([
      ...args, "-filter_complex", `[1:a]aresample=48000,apad,atrim=0:${total.toFixed(3)},aformat=channel_layouts=stereo[aout]`,
      "-map", "0:v", "-map", "[aout]", "-sn", "-c:v", "copy",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", "-t", total.toFixed(3), out,
    ]);
    return { data: await readFile(out), durationSec: await probeDuration(out) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
