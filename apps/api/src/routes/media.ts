import { notify } from "../notify/index.js";
import sharp from "sharp";
import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { prisma, prismaBase } from "../lib/db.js";
import { DEFAULT_ORG_ID, withOrg } from "../lib/tenant.js";
import { badRequest, notFound } from "../lib/errors.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { absPath, ALLOWED_UPLOAD_MIME, deleteMediaFile, extFor, publicUrl, saveMedia } from "../lib/storage.js";
import { idParam, parse } from "./_util.js";
import { env } from "../config/env.js";
import type { MediaOrigin } from "../generated/prisma/enums.js";

const ORIGINS = ["REAL_SCHOOL_PHOTO", "AI_GENERATED", "LICENSED_STOCK", "RENDERED_CREATIVE", "UPLOADED_OTHER"] as const;

export function mediaDto(m: { id: string; publicToken: string; mimeType: string } & Record<string, unknown>) {
  const { storageKey: _s, ...rest } = m as Record<string, unknown>;
  return { ...rest, url: `/media/p/${m.publicToken}.${extFor(m.mimeType)}`, publicUrl: publicUrl(m as never) };
}

export const REVIEW_TAG = "needs-review";

/**
 * Phone photos: apply the EXIF rotation (so they are never sideways), strip EXIF/GPS location data,
 * and cap the long side at 3000 px. Other files pass through unchanged.
 */
async function normaliseUpload(f: { data: Buffer; mime: string; name: string }) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(f.mime)) return f;
  try {
    const img = sharp(f.data, { failOn: "none" }).rotate().resize({ width: 3000, height: 3000, fit: "inside", withoutEnlargement: true });
    const data = f.mime === "image/png" ? await img.png().toBuffer() : f.mime === "image/webp" ? await img.webp({ quality: 90 }).toBuffer() : await img.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    return { ...f, data };
  } catch {
    throw badRequest(`"${f.name}" is not a readable image`);
  }
}

export async function mediaRoutes(app: FastifyInstance) {
  app.get("/", { preHandler: requireAuth(undefined, { uploader: true }) }, async (req) => {
    const q = parse(z.object({ origin: z.enum(ORIGINS).optional(), kind: z.string().optional(), q: z.string().optional(), review: z.coerce.boolean().optional(), mine: z.coerce.boolean().optional(), take: z.coerce.number().max(200).default(60), skip: z.coerce.number().default(0) }), req.query);
    const where = {
      ...(q.origin ? { origin: q.origin } : {}), ...(q.kind ? { kind: q.kind } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: "insensitive" as const } }, { tags: { has: q.q.toLowerCase() } }] } : {}),
      ...(q.review ? { tags: { has: REVIEW_TAG } } : {}),
      // Staff uploaders only ever see their own uploads.
      ...(req.user!.role === "UPLOADER" || q.mine ? { uploadedBy: req.user!.id } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.mediaAsset.findMany({ where, orderBy: { createdAt: "desc" }, take: q.take, skip: q.skip, include: { _count: { select: { postMedia: true } } } }),
      prisma.mediaAsset.count({ where }),
    ]);
    return { items: items.map(mediaDto), total };
  });

  /** Multipart upload. Fields: origin, title, tags (comma), containsIdentifiableStudents, consentDocumented, consentReference, licenseInfo. */
  app.post("/", { preHandler: requireAuth("media:upload") }, async (req) => {
    const fields: Record<string, string> = {};
    const files: { data: Buffer; mime: string; name: string }[] = [];
    for await (const part of req.parts()) {
      if (part.type === "file") {
        if (/heic|heif/i.test(part.mimetype)) throw badRequest("iPhone HEIC photos can't be used. On the iPhone choose Settings → Camera → Formats → Most Compatible, or share the photo as JPEG.");
        if (!ALLOWED_UPLOAD_MIME.includes(part.mimetype)) throw badRequest(`File type ${part.mimetype} is not allowed`);
        files.push(await normaliseUpload({ data: await part.toBuffer(), mime: part.mimetype, name: part.filename }));
      } else fields[part.fieldname] = String(part.value);
    }
    if (!files.length) throw badRequest("No file uploaded");
    const isStaff = req.user!.role === "UPLOADER";
    // Staff uploads are always real school photos/videos and wait for review before the agent can use them.
    const origin = (isStaff ? "REAL_SCHOOL_PHOTO" : fields.origin ?? "REAL_SCHOOL_PHOTO") as MediaOrigin;
    if (!ORIGINS.includes(origin as (typeof ORIGINS)[number])) throw badRequest("Invalid origin");
    const created = [];
    for (const f of files) {
      const asset = await saveMedia({
        data: f.data, mimeType: f.mime, origin, title: (fields.title || f.name).slice(0, 200),
        tags: [...new Set([...(fields.tags ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean), ...(isStaff ? ["staff-upload", REVIEW_TAG] : [])])].slice(0, 30),
        description: fields.description?.slice(0, 2000) || undefined,
        uploadedBy: req.user!.id,
        pendingReview: isStaff,
        containsIdentifiableStudents: fields.containsIdentifiableStudents === "true",
        consentDocumented: fields.consentDocumented === "true",
        consentReference: fields.consentReference || undefined,
        licenseInfo: fields.licenseInfo || undefined,
      });
      created.push(asset);
      await audit({ userId: req.user!.id, action: "media.uploaded", entityType: "media", entityId: asset.id, details: { origin, title: asset.title, identifiable: asset.containsIdentifiableStudents, consent: asset.consentDocumented } });
    }
    if (isStaff) {
      await notify({
        event: "approval_needed", severity: "info",
        title: `${created.length} new staff photo${created.length > 1 ? "s" : ""} to review`,
        body: `${req.user!.name} uploaded ${created.length} file${created.length > 1 ? "s" : ""} from the phone upload page. Review them in Media Library → Waiting for review before the agent can use them.`,
        dedupeKey: `staffupload:${req.user!.id}:${new Date().toISOString().slice(0, 13)}`,
      });
    }
    return { items: created.map(mediaDto) };
  });

  app.patch("/:id", { preHandler: requireAuth("media:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().max(200).optional(), description: z.string().max(2000).nullable().optional(), tags: z.array(z.string().max(40)).max(30).optional(), origin: z.enum(ORIGINS).optional(), containsIdentifiableStudents: z.boolean().optional(), consentDocumented: z.boolean().optional(), consentReference: z.string().max(300).nullable().optional(), licenseInfo: z.string().max(500).nullable().optional(), approve: z.boolean().optional() }), req.body);
    const { approve, ...b2 } = b;
    const cur = await prisma.mediaAsset.findUniqueOrThrow({ where: { id } });
    // AI images can never be relabelled as real school photos.
    if (cur.origin === "AI_GENERATED" && b.origin && b.origin !== "AI_GENERATED") throw badRequest("AI-generated media cannot be relabelled as real or stock photos");
    const identifiable = b.containsIdentifiableStudents ?? cur.containsIdentifiableStudents;
    const consent = b.consentDocumented ?? cur.consentDocumented;
    let tags = (b2.tags ?? cur.tags).map((t) => t.toLowerCase());
    if (approve) tags = tags.filter((t) => t !== REVIEW_TAG);
    const pending = tags.includes(REVIEW_TAG);
    const m = await prisma.mediaAsset.update({ where: { id }, data: { ...b2, tags, approvedForUse: !pending && !(identifiable && !consent) } });
    await audit({ userId: req.user!.id, action: approve ? "media.approved" : "media.updated", entityType: "media", entityId: id, details: b });
    return mediaDto(m);
  });

  app.delete("/:id", { preHandler: requireAuth("media:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const used = await prisma.postMedia.count({ where: { mediaId: id, post: { status: { in: ["PUBLISHED", "SCHEDULED", "PUBLISHING", "PARTIALLY_PUBLISHED"] } } } });
    if (used) throw badRequest("This media is used by a scheduled or published post and cannot be deleted");
    const m = await prisma.mediaAsset.findUniqueOrThrow({ where: { id } });
    await prisma.postMedia.deleteMany({ where: { mediaId: id } });
    await prisma.brandAsset.deleteMany({ where: { mediaId: id } });
    await prisma.mediaAsset.delete({ where: { id } });
    await deleteMediaFile(m);
    await audit({ userId: req.user!.id, action: "media.deleted", entityType: "media", entityId: id, details: { title: m.title } });
    return { ok: true };
  });
}

/** Public media for Meta's crawlers: /media/p/<unguessable-token>.<ext> (supports Range for video). */
export async function publicMediaRoutes(app: FastifyInstance) {
  const handler = async (req: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) => {
    const { file } = req.params as { file: string };
    const token = file.replace(/\.[a-z0-9]+$/i, "");
    const asset = await prismaBase.mediaAsset.findUnique({ where: { publicToken: token } });
    if (!asset) throw notFound("Media");
    const path = absPath(asset.storageKey);
    const st = await stat(path).catch(() => null);
    if (!st) throw notFound("Media file");
    reply.header("content-type", asset.mimeType).header("cache-control", "public, max-age=86400").header("accept-ranges", "bytes").header("x-robots-tag", "noindex");
    const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
    if (range && req.method === "GET") {
      const start = range[1] ? parseInt(range[1], 10) : 0;
      const end = range[2] ? Math.min(parseInt(range[2], 10), st.size - 1) : st.size - 1;
      reply.code(206).header("content-range", `bytes ${start}-${end}/${st.size}`).header("content-length", end - start + 1);
      return reply.send(createReadStream(path, { start, end }));
    }
    reply.header("content-length", st.size);
    if (req.method === "HEAD") return reply.send();
    return reply.send(createReadStream(path));
  };
  app.get("/media/p/:file", handler);

  /** Wide (1200×628) or square (1080×1080) version of a creative for Facebook link cards. */
  app.get("/media/sc/:file", async (req, reply) => {
    const m = (req.params as { file: string }).file.match(/^([A-Za-z0-9_-]+)-(wide|square)\.jpg$/);
    if (!m) throw notFound("Media");
    const asset = await prismaBase.mediaAsset.findUnique({ where: { publicToken: m[1] } });
    if (!asset || !asset.mimeType.startsWith("image/")) throw notFound("Media");
    const [w, h] = m[2] === "square" ? [1080, 1080] : [1200, 628];
    const src = await readFile(absPath(asset.storageKey));
    const bg = await sharp(src).resize(Math.round(w / 8), Math.round(h / 8), { fit: "cover" }).blur(3).modulate({ brightness: 0.7 }).resize(w, h).toBuffer();
    const fg = await sharp(src).resize(w, h, { fit: "inside" }).toBuffer();
    const out = await sharp(bg).composite([{ input: fg, gravity: "center" }]).jpeg({ quality: 88 }).toBuffer();
    reply.header("content-type", "image/jpeg").header("cache-control", "public, max-age=86400").header("x-robots-tag", "noindex");
    return reply.send(out);
  });

  /**
   * Share card for Facebook posts with a WhatsApp button: Facebook reads this page's Open Graph tags to show the
   * post's own picture, while the button (and a tap on the picture) opens WhatsApp. People rarely land here.
   */
  app.get("/media/s/:token", async (req, reply) => {
    const { token } = req.params as { token: string };
    const asset = await prismaBase.mediaAsset.findUnique({ where: { publicToken: token.replace(/\.html$/, "") } });
    if (!asset || !asset.mimeType.startsWith("image/")) throw notFound("Post");
    const q = req.query as { t?: string; d?: string };
    const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
    const school = await withOrg(asset.organizationId ?? DEFAULT_ORG_ID, () => prisma.schoolProfile.findFirst());
    const title = esc((q.t ?? asset.title ?? school?.name ?? "").slice(0, 120));
    const desc = esc((q.d ?? "").slice(0, 300));
    // Facebook crops link pictures: a wide card for single posts, a square one for carousel cards. The whole
    // creative is fitted in, over a soft blurred copy of itself, so nothing (name, contact row) is cut off.
    const shape = (req.query as { f?: string }).f === "square" ? "square" : "wide";
    const img = `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/media/sc/${asset.publicToken}-${shape}.jpg`;
    const [ogW, ogH] = shape === "square" ? [1080, 1080] : [1200, 628];
    const wa = (school?.whatsapp ?? "").replace(/\D/g, "");
    const waUrl = wa ? `https://wa.me/${wa.length === 10 ? `91${wa}` : wa}?text=Hi` : "";
    reply.header("content-type", "text/html; charset=utf-8").header("cache-control", "public, max-age=3600").header("x-robots-tag", "noindex");
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="${img}"><meta property="og:image:width" content="${ogW}"><meta property="og:image:height" content="${ogH}">
<meta property="og:url" content="${esc(`${env.PUBLIC_BASE_URL.replace(/\/$/, "")}${req.url}`)}">
</head><body style="margin:0;font-family:sans-serif;text-align:center"><img src="${publicUrl(asset)}" alt="" style="max-width:100%"><p>${waUrl ? `<a href="${waUrl}">Chat with us on WhatsApp</a>` : ""}</p></body></html>`;
  });
}
