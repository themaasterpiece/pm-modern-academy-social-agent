import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { renderIllustration } from "./illustration.js";
import type { BinaryResult, VideoProvider, VideoRequest } from "../ai/types.js";

export function runFfmpeg(args: string[], timeoutMs = 10 * 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.FFMPEG_PATH ?? "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
    let stderr = "";
    p.stderr.on("data", (d) => (stderr += d.toString()));
    const timer = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-800)}`));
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
