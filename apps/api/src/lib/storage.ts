import { mkdir, readFile, writeFile, unlink, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { env } from "../config/env.js";
import { prisma } from "./db.js";
import { randomToken, sha256 } from "./crypto.js";
import type { MediaAsset, MediaOrigin } from "../generated/prisma/client.js";

export const MEDIA_ROOT = path.resolve(env.MEDIA_ROOT);

const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/quicktime": "mov", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/mp4": "m4a",
  "font/ttf": "ttf", "font/otf": "otf",
};
export const ALLOWED_UPLOAD_MIME = Object.keys(EXT);

export function extFor(mime: string): string {
  return EXT[mime] ?? "bin";
}

export function absPath(storageKey: string): string {
  const p = path.resolve(MEDIA_ROOT, storageKey);
  if (!p.startsWith(MEDIA_ROOT + path.sep)) throw new Error("Invalid storage key");
  return p;
}

export interface SaveMediaInput {
  data: Buffer;
  mimeType: string;
  origin: MediaOrigin;
  title?: string;
  description?: string;
  tags?: string[];
  aiProvider?: string;
  aiModel?: string;
  aiPrompt?: string;
  uploadedBy?: string;
  containsIdentifiableStudents?: boolean;
  consentDocumented?: boolean;
  consentReference?: string;
  licenseInfo?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  /** Staff uploads wait for a reviewer before the agent may use them. */
  pendingReview?: boolean;
}

export async function saveMedia(input: SaveMediaInput): Promise<MediaAsset> {
  const kind = input.mimeType.startsWith("image/") ? "image" : input.mimeType.startsWith("video/") ? "video" : input.mimeType.startsWith("audio/") ? "audio" : "font";
  let { width, height } = input;
  if (kind === "image" && (!width || !height)) {
    const meta = await sharp(input.data).metadata();
    width = meta.width;
    height = meta.height;
  }
  const now = new Date();
  const token = randomToken(18);
  const storageKey = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${token}.${extFor(input.mimeType)}`;
  const file = absPath(storageKey);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, input.data);
  // Real photos with identifiable students are blocked from use until consent is documented.
  const approvedForUse = !input.pendingReview && !(input.containsIdentifiableStudents && !input.consentDocumented);
  return prisma.mediaAsset.create({
    data: {
      origin: input.origin, kind, mimeType: input.mimeType, storageKey, publicToken: token,
      width, height, durationSec: input.durationSec, bytes: input.data.length, sha256: sha256(input.data),
      title: input.title, description: input.description, tags: input.tags ?? [],
      aiProvider: input.aiProvider, aiModel: input.aiModel, aiPrompt: input.aiPrompt?.slice(0, 4000), uploadedBy: input.uploadedBy,
      containsIdentifiableStudents: input.containsIdentifiableStudents ?? false,
      consentDocumented: input.consentDocumented ?? false, consentReference: input.consentReference,
      licenseInfo: input.licenseInfo, approvedForUse,
    },
  });
}

export async function readMedia(asset: Pick<MediaAsset, "storageKey">): Promise<Buffer> {
  return readFile(absPath(asset.storageKey));
}

export async function deleteMediaFile(asset: Pick<MediaAsset, "storageKey">) {
  await unlink(absPath(asset.storageKey)).catch(() => undefined);
}

export async function mediaExists(asset: Pick<MediaAsset, "storageKey">): Promise<boolean> {
  return stat(absPath(asset.storageKey)).then(() => true, () => false);
}

/** Public, unguessable URL that Meta's servers fetch media from. */
export function publicUrl(asset: Pick<MediaAsset, "publicToken" | "mimeType">): string {
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/media/p/${asset.publicToken}.${extFor(asset.mimeType)}`;
}
