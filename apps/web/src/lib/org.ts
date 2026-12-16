/**
 * Which organization this page belongs to: the first part of the address, /<org>/… .
 * Old addresses without one (/approvals, /m?day=…) open PM Modern Academy's pages, so earlier
 * links, bookmarks and installed phone apps keep working.
 */
export const DEFAULT_ORG = "pm-modern-academy";

/** Top-level pages of the dashboard (the old, organization-less addresses). */
const APP_PAGES = new Set([
  "", "login", "upload", "m", "approvals", "calendar", "studio", "competitors", "brand", "media-library", "integrations",
  "analytics", "admissions", "automation", "notifications", "publishing", "settings", "users", "invite", "welcome",
]);

const seg = window.location.pathname.split("/")[1] ?? "";

/** "admin" = the platform administrator's area (no organization). */
export const IS_ADMIN_AREA = seg === "admin";

/** Plain public pages served as static files (public/privacy/index.html …). */
const STATIC_PAGES = new Set(["privacy", "data-deletion"]);

function resolve(): string | null {
  if (IS_ADMIN_AREA) return null;
  if (STATIC_PAGES.has(seg)) { window.location.replace(`/${seg}/index.html`); return null; }
  if (APP_PAGES.has(seg)) {
    const { pathname, search, hash } = window.location;
    const remembered = localStorage.getItem("org") || DEFAULT_ORG;
    window.location.replace(`/${remembered}${pathname === "/" ? "/" : pathname}${search}${hash}`);
    return remembered;
  }
  localStorage.setItem("org", seg);
  return seg;
}

/** The organization slug, or null in the admin area. */
export const ORG: string | null = resolve();

/** React Router basename for this page. */
export const BASENAME = ORG ? `/${ORG}` : "/admin";

/** Full path inside the current organization, for links that leave React Router (window.location, <a>). */
export const orgHref = (path: string, slug: string | null = ORG) => `${slug ? `/${slug}` : ""}${path.startsWith("/") ? path : `/${path}`}`;

export interface Branding { slug: string; name: string; shortName: string | null; status: string; primaryColor: string | null; logoUrl: string | null }

/** Browser tab: the organization's name and logo. */
export function applyBranding(b: Branding | null) {
  document.title = b ? `${b.name} · Social` : "Social media agent · Admin";
  const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (manifest && b) manifest.href = `/api/org/manifest?org=${encodeURIComponent(b.slug)}`;
  const href = b?.logoUrl ?? "/favicon.svg";
  for (const el of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]'))) {
    el.href = href;
    if (el.rel === "icon") el.type = b?.logoUrl ? "image/png" : "image/svg+xml";
  }
}
