import { prismaBase } from "./db.js";
import { currentOrgId } from "./tenant.js";

const cache = new Map<string, { slug: string; name: string; at: number }>();

/** Slug and name of the current organization (cached for a minute). */
export async function currentOrg(): Promise<{ id: string; slug: string; name: string }> {
  const id = currentOrgId();
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 60_000) return { id, slug: hit.slug, name: hit.name };
  const o = await prismaBase.organization.findUnique({ where: { id }, select: { slug: true, name: true } });
  const v = { slug: o?.slug ?? "pm-modern-academy", name: o?.name ?? "PM Modern Academy", at: Date.now() };
  cache.set(id, v);
  return { id, slug: v.slug, name: v.name };
}

/** Turns an app path like "/m?day=…" into the current organization's "/<slug>/m?day=…". */
export async function orgPath(path: string): Promise<string> {
  if (/^https?:/.test(path)) return path;
  const { slug } = await currentOrg();
  if (path.startsWith(`/${slug}/`) || path === `/${slug}`) return path;
  return `/${slug}${path.startsWith("/") ? "" : "/"}${path}`;
}
