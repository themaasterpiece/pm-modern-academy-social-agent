import { esc, rgba, readableOn, textBlock, textWidthEm } from "./svg.js";
import type { BrandContext, Size, TemplateData } from "./templates.js";

/**
 * "Looks" give every post its own design instead of one fixed template: six photo layouts, three type
 * styles, three colour treatments, three call-to-action styles and a type-scale factor. The generator
 * picks a look per post and avoids repeating the layouts used by the last few posts, so a feed of
 * consecutive posts never looks like the same template with different words.
 */
export const PHOTO_LAYOUTS = ["classic", "top", "panel", "card", "centered", "side"] as const;
export type PhotoLayout = (typeof PHOTO_LAYOUTS)[number];
export type TypeStyle = "sans" | "serif" | "display";
export type Tone = "brand" | "ink" | "warm";
export type CtaStyle = "pill" | "outline" | "arrow";

export interface Look {
  layout: PhotoLayout;
  type: TypeStyle;
  tone: Tone;
  cta: CtaStyle;
  /** Multiplies headline sizes (0.85 = quieter, 1.2 = poster-like). */
  scale: number;
}

export const DEFAULT_LOOK: Look = { layout: "classic", type: "sans", tone: "brand", cta: "pill", scale: 1 };

const TYPES: TypeStyle[] = ["sans", "serif", "display"];
const TONES: Tone[] = ["brand", "ink", "warm"];
const CTAS: CtaStyle[] = ["pill", "outline", "arrow"];
const SCALES = [0.9, 1, 1.12, 1.22];

/** Deterministic look for a seed; layouts in `avoid` (recently used) are skipped when possible. */
export function pickLook(seed: number, avoid: string[] = [], preferred: string[] = []): Look {
  const s = Math.abs(seed | 0);
  const free = PHOTO_LAYOUTS.filter((l) => !avoid.includes(l));
  // The competitor design brief's preferred layouts are used about two times in three, while still avoiding repeats.
  const liked = free.filter((l) => preferred.includes(l));
  const pool = liked.length && s % 3 !== 2 ? liked : free.length ? free : [...PHOTO_LAYOUTS];
  return {
    layout: pool[s % pool.length],
    type: TYPES[Math.floor(s / 7) % TYPES.length],
    tone: TONES[Math.floor(s / 31) % TONES.length],
    cta: CTAS[Math.floor(s / 113) % CTAS.length],
    scale: SCALES[Math.floor(s / 401) % SCALES.length],
  };
}

const DEVANAGARI = /[ऀ-ॿ]/;

export function headFont(look: Look, text: string, b: BrandContext): { family: string; weight: number; upper: boolean } {
  const hi = DEVANAGARI.test(text);
  if (look.type === "serif") return { family: hi ? "'Noto Serif Devanagari', 'Noto Serif Display', serif" : "'Noto Serif Display', 'Noto Serif Devanagari', serif", weight: 700, upper: false };
  if (look.type === "display") return { family: hi ? `'${b.hindiFont}', 'Noto Sans Display', sans-serif` : `'Noto Sans Display', '${b.hindiFont}', sans-serif`, weight: 700, upper: !hi && text.length <= 34 };
  return { family: hi ? `'${b.hindiFont}', '${b.latinFont}', sans-serif` : `'${b.latinFont}', '${b.hindiFont}', sans-serif`, weight: 800, upper: false };
}

export function bodyFont(text: string, b: BrandContext): string {
  return DEVANAGARI.test(text) ? `'${b.hindiFont}', '${b.latinFont}', sans-serif` : `'${b.latinFont}', '${b.hindiFont}', sans-serif`;
}

/** Overlay / panel colours for a tone. */
export function toneColours(tone: Tone, b: BrandContext): { deep: string; highlight: string; paper: string; ink: string } {
  if (tone === "ink") return { deep: "#101318", highlight: b.secondary, paper: "#FFFFFF", ink: "#101318" };
  if (tone === "warm") return { deep: darken(b.accent, 0.55), highlight: "#F7D08A", paper: "#FBF5EA", ink: darken(b.accent, 0.6) };
  return { deep: b.primary, highlight: b.secondary, paper: "#FFFFFF", ink: b.text };
}

function darken(hex: string, pct: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  const f = (c: number) => Math.max(0, Math.round(c * (1 - pct)));
  return `#${((f((n >> 16) & 255) << 16) | (f((n >> 8) & 255) << 8) | f(n & 255)).toString(16).padStart(6, "0")}`;
}

/** Where the logo (or the text wordmark when no logo is uploaded) goes, and which corner the image note uses. */
export interface PhotoMeta { logo: { x: number; y: number; h: number; align: "left" | "right" | "center" }; note: "tr" | "tl" | "br" | "under" }

const M = 72;

export function photoMeta(s: Size, look: Look): PhotoMeta {
  const story = s.height >= 1900;
  const top = story ? 220 : 60;
  const h = story ? 110 : 92;
  const bottom = story ? s.height - 420 - h : s.height - 96 - h;
  switch (look.layout) {
    case "top": return { logo: { x: M, y: bottom, h: h - 10, align: "left" }, note: "tr" };
    case "panel": return { logo: { x: M, y: top, h, align: "left" }, note: "under" };
    case "card": return { logo: { x: s.width - M, y: top, h: h - 6, align: "right" }, note: "under" };
    case "centered": return { logo: { x: s.width / 2, y: top, h, align: "center" }, note: "under" };
    case "side": return { logo: { x: M, y: bottom, h: h - 10, align: "left" }, note: "tr" };
    default: return { logo: { x: M, y: top, h, align: "left" }, note: "under" };
  }
}

/** School-name font: Cinzel Bold (SIL OFL, bundled), chosen by the school over Algerian-style alternatives. */
export const NAME_FONT = "'Cinzel', 'Algerian', 'Noto Serif Display', serif";
const NAME_EM = 0.84; // average width of one capital in the name font, in em

export interface LockupGeometry { logoX: number; logoY: number; logoW: number; logoH: number; nameX: number; nameBaseline: number; nameSize: number; anchor: "start" | "end" }

/**
 * The brand lockup: logo (or a simple mark when no logo is uploaded) with the school name beside it in big,
 * bold red capitals. Placement follows the slot's alignment; the name shrinks to fit the canvas width.
 */
export function lockupGeometry(b: BrandContext, m: PhotoMeta["logo"], s: Size): LockupGeometry {
  const logoH = m.h;
  const logoW = b.hasLogo ? Math.round(logoH * Math.min(2.4, Math.max(0.6, b.logoAspect ?? 1))) : Math.round(logoH * 0.7);
  const gap = Math.round(logoH * 0.16);
  const name = b.schoolName.toUpperCase();
  const avail = (m.align === "center" ? s.width - M * 2 : m.align === "left" ? s.width - m.x - M : m.x - M) - logoW - gap;
  const nameSize = Math.max(30, Math.min(Math.round(logoH * 0.62), Math.floor(avail / (name.length * NAME_EM))));
  const nameW = Math.round(name.length * nameSize * NAME_EM);
  const total = logoW + gap + nameW;
  const left = m.align === "left" ? m.x : m.align === "right" ? m.x - total : m.x - total / 2;
  const nameBaseline = Math.round(m.y + logoH / 2 + nameSize * 0.36);
  return m.align === "right"
    ? { logoX: Math.round(m.x - logoW), logoY: m.y, logoW, logoH, nameX: Math.round(m.x - logoW - gap), nameBaseline, nameSize, anchor: "end" }
    : { logoX: Math.round(left), logoY: m.y, logoW, logoH, nameX: Math.round(left + logoW + gap), nameBaseline, nameSize, anchor: "start" };
}

/** SVG for the lockup's name (and the mark when there is no logo image; the logo itself is composited by compose.ts). */
export function lockup(b: BrandContext, m: PhotoMeta["logo"], s: Size, onDark: boolean): string {
  const g = lockupGeometry(b, m, s);
  const red = b.nameColor ?? b.accent;
  let out = "";
  if (!b.hasLogo) {
    const r = g.logoW / 2;
    out += `<circle cx="${g.logoX + r}" cy="${g.logoY + g.logoH / 2}" r="${r}" fill="${b.primary}" stroke="#FFFFFF" stroke-width="3"/>
      <text x="${g.logoX + r}" y="${g.logoY + g.logoH / 2 + r * 0.36}" text-anchor="middle" font-family="${NAME_FONT}" font-size="${Math.round(r * 0.9)}" font-weight="700" fill="${b.secondary}">PM</text>`;
  }
  // White outline + soft shadow keep red legible on photos and dark panels.
  const outline = onDark ? ` stroke="#FFFFFF" stroke-width="${Math.max(2, Math.round(g.nameSize * 0.05))}" stroke-linejoin="round" paint-order="stroke" filter="url(#shadow)"` : "";
  out += `<text x="${g.nameX}" y="${g.nameBaseline}" text-anchor="${g.anchor}" font-family="${NAME_FONT}" font-size="${g.nameSize}" font-weight="700" letter-spacing="${(g.nameSize * 0.04).toFixed(1)}" word-spacing="${(g.nameSize * 0.3).toFixed(1)}" fill="${red}"${outline}>${esc(b.schoolName.toUpperCase())}</text>`;
  return out;
}

/** Logo slot for the text-only templates (tips, quotes, carousel slides, posters). */
export function cardLogoSlot(template: string, s: Size): PhotoMeta["logo"] {
  void s;
  return template === "quote" ? { x: s.width - M, y: 52, h: 96, align: "right" } : { x: M, y: 52, h: 96, align: "left" };
}

function smallCaps(text: string, x: number, y: number, colour: string, b: BrandContext, anchor: "start" | "middle" = "start", size = 24): string {
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${bodyFont(text, b)}" font-size="${size}" font-weight="700" letter-spacing="${DEVANAGARI.test(text) ? 0 : 4}" fill="${colour}">${esc(DEVANAGARI.test(text) ? text : text.toUpperCase())}</text>`;
}

function cta(style: CtaStyle, text: string, x: number, y: number, fill: string, onColour: string, b: BrandContext, anchor: "start" | "middle" = "start"): { svg: string; h: number } {
  const fam = bodyFont(text, b);
  if (style === "arrow") {
    const size = 34;
    const label = `${text}  →`;
    const w = Math.round(label.length * size * 0.55);
    const left = anchor === "middle" ? x - w / 2 : x;
    return { svg: `<g><text x="${anchor === "middle" ? x : left}" y="${y + size}" text-anchor="${anchor}" font-family="${fam}" font-size="${size}" font-weight="700" fill="${fill}">${esc(label)}</text>
      <rect x="${left}" y="${y + size + 14}" width="${Math.min(w, 520)}" height="4" fill="${fill}"/></g>`, h: size + 22 };
  }
  const size = 32;
  const w = Math.min(860, Math.round(text.length * size * 0.56 + 88));
  const left = anchor === "middle" ? x - w / 2 : x;
  if (style === "outline") {
    return { svg: `<g><rect x="${left + 2}" y="${y + 2}" rx="8" width="${w - 4}" height="68" fill="none" stroke="${fill}" stroke-width="3"/>
      <text x="${left + w / 2}" y="${y + 46}" text-anchor="middle" font-family="${fam}" font-size="${size}" font-weight="700" fill="${fill}">${esc(text)}</text></g>`, h: 72 };
  }
  return { svg: `<g><rect x="${left}" y="${y}" rx="36" width="${w}" height="72" fill="${fill}"/>
    <text x="${left + w / 2}" y="${y + 47}" text-anchor="middle" font-family="${fam}" font-size="${size}" font-weight="700" fill="${onColour}">${esc(text)}</text></g>`, h: 72 };
}

/** Phone, WhatsApp, website and short address from the School profile — whatever has been filled in. */
export function contactText(b: BrandContext, withWhatsapp = true): string {
  const addr = b.address ? b.address.split(",").slice(0, 2).join(",").trim() : "";
  const waDigits = (b.whatsapp ?? "").replace(/\D/g, "").slice(-10);
  // When the WhatsApp button is shown, don't repeat its number in the "Call" list.
  const phones = (b.phone ?? "").split(/[/,;|]+/).map((x) => x.trim()).filter((x) => x && (withWhatsapp || !waDigits || x.replace(/\D/g, "").slice(-10) !== waDigits));
  const parts = [phones.length ? `Call ${phones.join(" / ")}` : "", withWhatsapp && b.whatsapp && b.whatsapp !== b.phone ? `WhatsApp ${b.whatsapp}` : "", b.website?.replace(/^https?:\/\//, "").replace(/\/$/, "") ?? "", addr];
  return parts.filter(Boolean).join(withWhatsapp ? "   •   " : "  •  ");
}

export const WHATSAPP_GREEN = "#25D366";

/** "9430217310" → "94302 17310"; other formats are left as typed. */
function prettyNumber(n: string): string {
  const d = n.replace(/\D/g, "");
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : n.trim();
}

/** Green "WhatsApp <number>" button (chat bubble icon + number). Returns its svg and width. */
export function whatsappPill(number: string, x: number, baseline: number, size: number): { svg: string; width: number } {
  const label = `WhatsApp ${prettyNumber(number)}`;
  const h = Math.round(size * 1.6), r = h * 0.31;
  const cyc = baseline - size * 0.35;
  const iconX = x + 14 + r;
  const width = Math.round(14 + 2 * r + 10 + textWidthEm(label, true) * size + 20);
  const svg = `<g><rect x="${x}" y="${(cyc - h / 2).toFixed(1)}" rx="${h / 2}" width="${width}" height="${h}" fill="${WHATSAPP_GREEN}"/>
    <circle cx="${iconX.toFixed(1)}" cy="${cyc.toFixed(1)}" r="${r.toFixed(1)}" fill="none" stroke="#FFFFFF" stroke-width="${(r * 0.22).toFixed(1)}"/>
    <path d="M ${(iconX - r * 0.72).toFixed(1)} ${(cyc + r * 0.62).toFixed(1)} l ${(-r * 0.38).toFixed(1)} ${(r * 0.5).toFixed(1)} l ${(r * 0.62).toFixed(1)} ${(-r * 0.16).toFixed(1)} z" fill="#FFFFFF"/>
    <path d="M ${(iconX - r * 0.38).toFixed(1)} ${(cyc - r * 0.42).toFixed(1)} q 0 ${(r * 0.8).toFixed(1)} ${(r * 0.8).toFixed(1)} ${(r * 0.8).toFixed(1)}" fill="none" stroke="#FFFFFF" stroke-width="${(r * 0.3).toFixed(1)}" stroke-linecap="round"/>
    <text x="${(iconX + r + 10).toFixed(1)}" y="${baseline}" font-family="'Noto Sans', sans-serif" font-size="${size}" font-weight="700" fill="#FFFFFF">${esc(label)}</text></g>`;
  return { svg, width };
}

/**
 * Contact row: a green WhatsApp button (when a WhatsApp number is set) followed by the phone, website and
 * locality. Shrinks the type until it fits maxWidth.
 */
export function contactRow(b: BrandContext, x: number, baseline: number, maxWidth: number, opts: { anchor?: "start" | "middle" | "end"; colour?: string; size?: number } = {}): string {
  const wa = b.whatsapp?.trim() ? b.whatsapp.trim() : "";
  const text = contactText(b, !wa);
  if (!text && !wa) return "";
  const gap = 22;
  // The WhatsApp button keeps a larger size; the text line shrinks first.
  let f = opts.size ?? 27, pf = f + 3;
  const measure = () => (wa ? whatsappPill(wa, 0, 0, pf).width : 0) + (wa && text ? gap : 0) + (text ? textWidthEm(text, true) * f : 0);
  while (measure() > maxWidth && (f > 19 || pf > 22)) { if (f > 19) f -= 1; else pf -= 1; }
  const total = measure();
  const anchor = opts.anchor ?? "middle";
  let cx = anchor === "middle" ? x - total / 2 : anchor === "end" ? x - total : x;
  let out = "";
  if (wa) { const p = whatsappPill(wa, Math.round(cx), baseline, pf); out += p.svg; cx += p.width + gap; }
  if (text) out += `<text x="${Math.round(cx)}" y="${baseline}" font-family="${bodyFont(text, b)}" font-size="${f}" font-weight="700" fill="${opts.colour ?? "#FFFFFF"}">${esc(text)}</text>`;
  return out;
}

/** Contact line on a translucent band so it reads on any photo. */
function contactBand(b: BrandContext, s: Size, baseline: number, opts: { anchor?: "start" | "middle" | "end"; x?: number; band?: boolean; colour?: string } = {}): string {
  if (!contactText(b) && !b.whatsapp) return "";
  const anchor = opts.anchor ?? "middle";
  const x = opts.x ?? (anchor === "middle" ? s.width / 2 : anchor === "start" ? M : s.width - M);
  const band = opts.band === false ? "" : `<rect x="0" y="${baseline - 40}" width="${s.width}" height="60" fill="#000000" fill-opacity="0.42"/>`;
  return band + contactRow(b, x, baseline, s.width - 2 * M, { anchor, colour: opts.colour });
}

/** Measure a text block's height without placing it. */
function measure(o: Parameters<typeof textBlock>[0]): number {
  return textBlock({ ...o, y: 0 }).height;
}

/**
 * Photo layouts (photo_headline, carousel_cover, story). The background photo, AI image or video sits
 * underneath; this returns the SVG body (no <svg> wrapper) with all text, shapes and the wordmark.
 */
export function photoLayoutSvg(s: Size, d: TemplateData, b: BrandContext, look: Look, opts: { swipe?: boolean }): string {
  const story = s.height >= 1900;
  const topSafe = story ? 220 : M;
  const bottomSafe = story ? 340 : 64;
  const W = s.width - M * 2;
  const c = toneColours(look.tone, b);
  const hf = headFont(look, d.headline, b);
  const headline = hf.upper ? d.headline.toUpperCase() : d.headline;
  const sc = look.scale;
  const ctaText = opts.swipe ? "Swipe to read" : d.cta;
  const meta = photoMeta(s, look);
  let body = "";

  const head = (o: { x: number; y: number; maxWidth: number; maxSize: number; colour: string; anchor?: "start" | "middle"; shadow?: boolean; maxLines?: number }) =>
    textBlock({ text: headline, x: o.x, y: o.y, maxWidth: o.maxWidth, maxLines: o.maxLines ?? 4, maxSize: Math.round(o.maxSize * sc), minSize: 44, color: o.colour, weight: hf.weight, lineHeight: look.type === "serif" ? 1.08 : 1.1, anchor: o.anchor, shadow: o.shadow, family: hf.family });
  const headH = (maxWidth: number, maxSize: number, maxLines = 4) =>
    measure({ text: headline, x: 0, y: 0, maxWidth, maxLines, maxSize: Math.round(maxSize * sc), minSize: 44, color: "", weight: hf.weight, lineHeight: look.type === "serif" ? 1.08 : 1.1, family: hf.family });
  const sub = (o: { x: number; y: number; maxWidth: number; colour: string; anchor?: "start" | "middle"; shadow?: boolean }) =>
    d.subtext ? textBlock({ text: d.subtext, x: o.x, y: o.y, maxWidth: o.maxWidth, maxLines: 3, maxSize: 36, minSize: 26, color: o.colour, weight: 500, lineHeight: 1.3, anchor: o.anchor, shadow: o.shadow, family: bodyFont(d.subtext, b) }) : { svg: "", height: 0, size: 0 };
  const subH = (maxWidth: number) => (d.subtext ? measure({ text: d.subtext, x: 0, y: 0, maxWidth, maxLines: 3, maxSize: 36, minSize: 26, color: "", weight: 500, lineHeight: 1.3, family: bodyFont(d.subtext, b) }) : 0);

  switch (look.layout) {
    case "top": {
      // Headline at the top over a fade from the top edge; logo and CTA at the bottom.
      body += `<defs><linearGradient id="lkTop" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.deep}" stop-opacity="0.95"/><stop offset="0.6" stop-color="${c.deep}" stop-opacity="0.55"/><stop offset="1" stop-color="${c.deep}" stop-opacity="0"/></linearGradient>
        <linearGradient id="lkBot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.6"/></linearGradient></defs>`;
      const hh = headH(W, 96);
      const block = (d.label ? 56 : 0) + hh + (d.subtext ? subH(W) + 16 : 0);
      body += `<rect width="${s.width}" height="${topSafe + block + 200}" fill="url(#lkTop)"/>`;
      body += `<rect y="${s.height - (story ? 620 : 300)}" width="${s.width}" height="${story ? 620 : 300}" fill="url(#lkBot)"/>`;
      let y = topSafe;
      if (d.label) { body += smallCaps(d.label, M, y + 26, c.highlight, b); y += 56; }
      body += head({ x: M, y, maxWidth: W, maxSize: 96, colour: "#FFFFFF", shadow: true }).svg;
      y += hh;
      if (d.subtext) body += sub({ x: M, y: y + 16, maxWidth: W, colour: rgba("#FFFFFF", 0.92), shadow: true }).svg;
      if (ctaText) body += cta(look.cta, ctaText, M, meta.logo.y - 72 - 28, c.highlight, readableOn(c.highlight), b).svg;
      body += contactBand(b, s, s.height - bottomSafe + (story ? -20 : 18));
      body += lockup(b, meta.logo, s, true);
      break;
    }
    case "panel": {
      // Photo on top, solid colour panel below with a gently slanted top edge.
      const panelCol = look.tone === "ink" ? "#FBF6EC" : look.tone === "warm" ? b.secondary : b.primary;
      const fg = readableOn(panelCol);
      const accent = look.tone === "brand" ? b.secondary : look.tone === "ink" ? b.primary : darken(b.accent, 0.3);
      const hh = headH(W, 84, 3);
      const content = (d.label ? 54 : 0) + hh + (d.subtext ? subH(W) + 14 : 0) + (ctaText ? 72 + 26 : 0);
      const panelTop = Math.min(s.height * (story ? 0.56 : 0.6), s.height - bottomSafe - content - 110);
      body += `<path d="M0 ${panelTop + 40} L ${s.width} ${panelTop} L ${s.width} ${s.height} L 0 ${s.height} Z" fill="${panelCol}"/>
        <rect x="${M}" y="${panelTop + 34}" width="120" height="8" fill="${accent}"/>`;
      let y = panelTop + 74;
      if (d.label) { body += smallCaps(d.label, M, y + 24, fg === "#FFFFFF" ? rgba("#FFFFFF", 0.8) : accent, b); y += 54; }
      body += head({ x: M, y, maxWidth: W, maxSize: 84, colour: fg, maxLines: 3 }).svg;
      y += hh;
      if (d.subtext) { const t = sub({ x: M, y: y + 10, maxWidth: W, colour: fg === "#FFFFFF" ? rgba("#FFFFFF", 0.88) : rgba(fg, 0.8) }); body += t.svg; y += t.height + 14; }
      if (ctaText) body += cta(look.cta, ctaText, M, y + 22, fg === "#FFFFFF" ? b.secondary : b.primary, fg === "#FFFFFF" ? readableOn(b.secondary) : "#FFFFFF", b).svg;
      body += contactBand(b, s, s.height - bottomSafe + (story ? -20 : 18), { anchor: "start", band: false, colour: fg === "#FFFFFF" ? "#FFFFFF" : fg });
      body += lockup(b, meta.logo, s, true);
      break;
    }
    case "card": {
      // Full-bleed photo with a light inset card holding the text.
      const cx = M - 24, cw = s.width - (M - 24) * 2, pad = 48;
      const iw = cw - pad * 2;
      const hh = headH(iw, 74, 3);
      const ch = pad + (d.label ? 50 : 0) + hh + (d.subtext ? subH(iw) + 12 : 0) + (ctaText ? 72 + 28 : 0) + 56 + pad - 10;
      const cy = s.height - bottomSafe - ch - (story ? 20 : 24);
      const ink = look.tone === "warm" ? c.ink : b.text;
      const accent = look.tone === "warm" ? darken(b.accent, 0.2) : b.primary;
      body += `<rect x="${cx}" y="${cy + 10}" rx="28" width="${cw}" height="${ch}" fill="#000" fill-opacity="0.18"/>
        <rect x="${cx}" y="${cy}" rx="28" width="${cw}" height="${ch}" fill="${c.paper}"/>
        <rect x="${cx}" y="${cy + 40}" width="10" height="${Math.min(ch - 80, 120)}" fill="${b.secondary}"/>`;
      let y = cy + pad;
      const x = cx + pad;
      if (d.label) { body += smallCaps(d.label, x, y + 22, accent, b, "start", 22); y += 50; }
      body += head({ x, y, maxWidth: iw, maxSize: 74, colour: ink, maxLines: 3 }).svg;
      y += hh;
      if (d.subtext) { const t = sub({ x, y: y + 6, maxWidth: iw, colour: rgba(ink, 0.78) }); body += t.svg; y += t.height + 12; }
      if (ctaText) { body += cta(look.cta, ctaText, x, y + 22, accent, "#FFFFFF", b).svg; y += 72 + 28; }
      body += contactRow(b, x, cy + ch - pad + 6, iw, { anchor: "start", colour: rgba(ink, 0.8), size: 24 });
      body += lockup(b, meta.logo, s, true);
      break;
    }
    case "centered": {
      // Tinted photo with a centred, poster-like headline between thin rules.
      body += `<rect width="${s.width}" height="${s.height}" fill="${c.deep}" fill-opacity="0.5"/><rect width="${s.width}" height="${s.height}" fill="url(#vignette)"/>`;
      const hh = headH(W - 40, 100);
      const total = (d.label ? 70 : 30) + hh + (d.subtext ? subH(W - 80) + 20 : 0) + (ctaText ? 72 + 40 : 0);
      let y = Math.max(topSafe + 160, (s.height - total) / 2 - (story ? 40 : 0));
      const cxm = s.width / 2;
      if (d.label) {
        body += `<rect x="${cxm - 260}" y="${y + 16}" width="140" height="2" fill="${c.highlight}"/><rect x="${cxm + 120}" y="${y + 16}" width="140" height="2" fill="${c.highlight}"/>`;
        body += smallCaps(d.label, cxm, y + 25, c.highlight, b, "middle", 22);
        y += 70;
      } else { body += `<rect x="${cxm - 60}" y="${y}" width="120" height="4" fill="${c.highlight}"/>`; y += 30; }
      body += head({ x: cxm, y, maxWidth: W - 40, maxSize: 100, colour: "#FFFFFF", anchor: "middle", shadow: true }).svg;
      y += hh;
      if (d.subtext) { const t = sub({ x: cxm, y: y + 14, maxWidth: W - 80, colour: rgba("#FFFFFF", 0.92), anchor: "middle", shadow: true }); body += t.svg; y += t.height + 20; }
      if (ctaText) body += cta(look.cta, ctaText, cxm, y + 30, c.highlight, readableOn(c.highlight), b, "middle").svg;
      body += contactBand(b, s, s.height - bottomSafe + (story ? -20 : 18));
      body += lockup(b, meta.logo, s, true);
      break;
    }
    case "side": {
      // Dark fade from the left with the text block in the left two-thirds, vertically centred.
      const tw = Math.round(s.width * 0.64);
      body += `<defs><linearGradient id="lkSide" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c.deep}" stop-opacity="0.94"/><stop offset="0.55" stop-color="${c.deep}" stop-opacity="0.7"/><stop offset="1" stop-color="${c.deep}" stop-opacity="0"/></linearGradient></defs>
        <rect width="${s.width}" height="${s.height}" fill="url(#lkSide)"/>`;
      const x = M + 34;
      const hh = headH(tw - 34, 88, 5);
      const total = (d.label ? 56 : 0) + hh + (d.subtext ? subH(tw - 34) + 16 : 0) + (ctaText ? 72 + 30 : 0);
      let y = Math.max(topSafe + 40, (s.height - total) / 2 - (story ? 60 : 20));
      body += `<rect x="${M}" y="${y}" width="8" height="${total}" fill="${c.highlight}"/>`;
      if (d.label) { body += smallCaps(d.label, x, y + 24, c.highlight, b); y += 56; }
      body += head({ x, y, maxWidth: tw - 34, maxSize: 88, colour: "#FFFFFF", maxLines: 5 }).svg;
      y += hh;
      if (d.subtext) { const t = sub({ x, y: y + 12, maxWidth: tw - 34, colour: rgba("#FFFFFF", 0.9) }); body += t.svg; y += t.height + 16; }
      if (ctaText) body += cta(look.cta, ctaText, x, y + 22, c.highlight, readableOn(c.highlight), b).svg;
      body += contactBand(b, s, s.height - bottomSafe + (story ? -20 : 18));
      body += lockup(b, meta.logo, s, true);
      break;
    }
    default: {
      // classic: fade from the bottom, text stacked bottom-up.
      body += `<defs><linearGradient id="lkClassic" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.deep}" stop-opacity="0"/><stop offset="0.45" stop-color="${c.deep}" stop-opacity="0.4"/><stop offset="1" stop-color="${c.deep}" stop-opacity="0.95"/></linearGradient></defs>
        <rect y="${s.height * 0.35}" width="${s.width}" height="${s.height * 0.65}" fill="url(#lkClassic)"/>`;
      body += lockup(b, meta.logo, s, true);
      if (d.label) body += smallCaps(d.label, M, meta.logo.y + meta.logo.h + 44, c.highlight, b);
      let y = s.height - bottomSafe - (story ? 80 : 60);
      if (ctaText) { const k = cta(look.cta, ctaText, M, y - 72, c.highlight, readableOn(c.highlight), b); body += k.svg; y -= 72 + 30; }
      if (d.subtext) { const h = subH(W); y -= h; body += sub({ x: M, y, maxWidth: W, colour: rgba("#FFFFFF", 0.92), shadow: true }).svg; y -= 16; }
      const hh = headH(W, 92);
      y -= hh;
      body += head({ x: M, y, maxWidth: W, maxSize: 92, colour: "#FFFFFF", shadow: true }).svg;
      body += contactBand(b, s, s.height - bottomSafe + (story ? -20 : 18));
    }
  }
  return body;
}

/** Colours for the text-only cards (tips, carousel slides, carousel end) per tone. */
export function cardColours(tone: Tone, b: BrandContext): { bg: string; bg2: string; fg: string; muted: string; accent: string; dark: boolean } {
  if (tone === "warm") return { bg: "#FBF5EA", bg2: "#F3E6CF", fg: b.text, muted: rgba(b.text, 0.75), accent: darken(b.accent, 0.15), dark: false };
  if (tone === "ink") return { bg: "#14171D", bg2: "#1E232C", fg: "#FFFFFF", muted: rgba("#FFFFFF", 0.82), accent: b.secondary, dark: true };
  return { bg: b.primary, bg2: darken(b.primary, 0.35), fg: "#FFFFFF", muted: rgba("#FFFFFF", 0.92), accent: b.secondary, dark: true };
}
