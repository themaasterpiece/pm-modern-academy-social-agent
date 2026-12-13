import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { badRequest, notFound } from "../lib/errors.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { absPath, ALLOWED_UPLOAD_MIME, deleteMediaFile, extFor, publicUrl, saveMedia } from "../lib/storage.js";
import { idParam, parse } from "./_util.js";
import type { MediaOrigin } from "../generated/prisma/enums.js";

const ORIGINS = ["REAL_SCHOOL_PHOTO", "AI_GENERATED", "LICENSED_STOCK", "RENDERED_CREATIVE", "UPLOADED_OTHER"] as const;

export function mediaDto(m: { id: string; publicToken: string; mimeType: string } & Record<string, unknown>) {
  const { storageKey: _s, ...rest } = m as Record<string, unknown>;
  return { ...rest, url: `/media/p/${m.publicToken}.${extFor(m.mimeType)}`, publicUrl: publicUrl(m as never) };
}

export async function mediaRoutes(app: FastifyInstance) {
  app.get("/", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({ origin: z.enum(ORIGINS).optional(), kind: z.string().optional(), q: z.string().optional(), take: z.coerce.number().max(200).default(60), skip: z.coerce.number().default(0) }), req.query);
    const where = { ...(q.origin ? { origin: q.origin } : {}), ...(q.kind ? { kind: q.kind } : {}), ...(q.q ? { OR: [{ title: { contains: q.q, mode: "insensitive" as const } }, { tags: { has: q.q.toLowerCase() } }] } : {}) };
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
        if (!ALLOWED_UPLOAD_MIME.includes(part.mimetype)) throw badRequest(`File type ${part.mimetype} is not allowed`);
        files.push({ data: await part.toBuffer(), mime: part.mimetype, name: part.filename });
      } else fields[part.fieldname] = String(part.value);
    }
    if (!files.length) throw badRequest("No file uploaded");
    const origin = (fields.origin ?? "REAL_SCHOOL_PHOTO") as MediaOrigin;
    if (!ORIGINS.includes(origin as (typeof ORIGINS)[number])) throw badRequest("Invalid origin");
    const created = [];
    for (const f of files) {
      const asset = await saveMedia({
        data: f.data, mimeType: f.mime, origin, title: (fields.title || f.name).slice(0, 200),
        tags: (fields.tags ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
        uploadedBy: req.user!.id,
        containsIdentifiableStudents: fields.containsIdentifiableStudents === "true",
        consentDocumented: fields.consentDocumented === "true",
        consentReference: fields.consentReference || undefined,
        licenseInfo: fields.licenseInfo || undefined,
      });
      created.push(asset);
      await audit({ userId: req.user!.id, action: "media.uploaded", entityType: "media", entityId: asset.id, details: { origin, title: asset.title, identifiable: asset.containsIdentifiableStudents, consent: asset.consentDocumented } });
    }
    return { items: created.map(mediaDto) };
  });

  app.patch("/:id", { preHandler: requireAuth("media:upload") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().max(200).optional(), description: z.string().max(2000).nullable().optional(), tags: z.array(z.string().max(40)).max(30).optional(), origin: z.enum(ORIGINS).optional(), containsIdentifiableStudents: z.boolean().optional(), consentDocumented: z.boolean().optional(), consentReference: z.string().max(300).nullable().optional(), licenseInfo: z.string().max(500).nullable().optional() }), req.body);
    const cur = await prisma.mediaAsset.findUniqueOrThrow({ where: { id } });
    // AI images can never be relabelled as real school photos.
    if (cur.origin === "AI_GENERATED" && b.origin && b.origin !== "AI_GENERATED") throw badRequest("AI-generated media cannot be relabelled as real or stock photos");
    const identifiable = b.containsIdentifiableStudents ?? cur.containsIdentifiableStudents;
    const consent = b.consentDocumented ?? cur.consentDocumented;
    const m = await prisma.mediaAsset.update({ where: { id }, data: { ...b, tags: b.tags?.map((t) => t.toLowerCase()), approvedForUse: !(identifiable && !consent) } });
    await audit({ userId: req.user!.id, action: "media.updated", entityType: "media", entityId: id, details: b });
    return mediaDto(m);
  });

  app.delete("/:id", { preHandler: requireAuth("media:upload") }, async (req) => {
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
    const asset = await prisma.mediaAsset.findUnique({ where: { publicToken: token } });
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
}
