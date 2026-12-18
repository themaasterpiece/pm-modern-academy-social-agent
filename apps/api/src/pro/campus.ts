import sharp from "sharp";
import type { MediaAsset } from "../generated/prisma/client.js";
import { prisma } from "../lib/db.js";
import { readMedia, saveMedia } from "../lib/storage.js";
import { topicKeys } from "../content/generator.js";

/**
 * The school's own campus photos in Pro posts, only where a scene is about the school itself (its building, rooms,
 * labs, library, grounds). Everything else stays AI-made, where AI gives the better picture. Photos of identifiable
 * students are used only with documented consent; logos and small pictures never.
 */

const PLACE = /\b(our (school|campus|building|classroom|classrooms|lab|labs|library|playground|ground|hall|bus|buses)|school (building|campus|gate|ground|premises|bus|buses|library|lab)|campus|classroom|classrooms|laborator(y|ies)|science lab|computer (lab|room)|smart ?class(es|room)?|library|playground|play area|sports ground|auditorium|assembly hall|activity room)\b/i;

/** Whether a scene shows the school's own place, so a real photo is the honest and better choice. */
export function sceneNeedsCampus(text: string): boolean {
  return PLACE.test(text);
}

/** Best-matching approved campus photo for a scene (scene words must match the photo's tags or title), or null. */
export async function campusPhotoFor(sceneText: string, skipIds: string[]): Promise<MediaAsset | null> {
  const rows = await prisma.mediaAsset.findMany({
    where: { origin: "REAL_SCHOOL_PHOTO", kind: "image", approvedForUse: true, NOT: [{ tags: { has: "logo" } }, { id: { in: skipIds } }] },
    include: { _count: { select: { postMedia: true } } },
    orderBy: { createdAt: "desc" }, take: 200,
  });
  const keys = topicKeys(sceneText);
  const best = rows
    .filter((m) => (!m.containsIdentifiableStudents || m.consentDocumented) && Math.max(m.width ?? 0, m.height ?? 0) >= 1000 && !/logo/i.test(m.title ?? ""))
    .map((m) => ({ m, score: [...topicKeys([...m.tags, m.title ?? ""].join(" ").toLowerCase())].filter((k) => keys.has(k)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.m._count.postMedia - b.m._count.postMedia)[0]?.m;
  return best ?? null;
}

/** A vertical 9:16 copy of a campus photo, as the starting frame for a cinematic shot. */
export async function verticalCopy(photo: MediaAsset): Promise<MediaAsset> {
  const data = await sharp(await readMedia(photo)).rotate().resize(1080, 1920, { fit: "cover", position: "attention" }).jpeg({ quality: 92 }).toBuffer();
  return saveMedia({ data, mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: `Campus photo (vertical): ${photo.title ?? ""}`.slice(0, 200), tags: ["pro", "campus-photo"], width: 1080, height: 1920, description: "Crop of the school's own photo, used as the first frame of a Pro video shot." });
}

export const CAMPUS_MODEL = "campus-photo";
