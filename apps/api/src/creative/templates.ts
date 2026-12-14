import { esc, fontFamily, readableOn, rgba, SHADOW_DEF, textBlock } from "./svg.js";
import { cardColours, DEFAULT_LOOK, headFont, photoLayoutSvg, type Look } from "./looks.js";

export interface BrandContext {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  text: string;
  schoolName: string;
  tagline?: string | null;
  phone?: string | null;
  website?: string | null;
  footerText?: string | null;
  hasLogo: boolean;
  latinFont: string;
  hindiFont: string;
}

export interface TemplateData {
  headline: string;
  subtext?: string;
  cta?: string;
  label?: string; // small category badge, e.g. "Parent Tip"
  bullets?: string[];
  attribution?: string;
  slideNumber?: number;
  slideTotal?: number;
  academicYear?: string;
  classes?: string[];
  swipeHint?: boolean;
  /** Small corner note on photo backgrounds, e.g. "Representative image" for AI or stock pictures. */
  imageNote?: string;
  /** Design variation (layout, type, colour, CTA style). Defaults to the classic look. */
  look?: Look;
}

export type TemplateName =
  | "photo_headline" | "tip_card" | "admission_poster" | "festival" | "quote" | "achievement"
  | "carousel_cover" | "carousel_content" | "carousel_end" | "story";

export interface Size { width: number; height: number }

export const SIZES = {
  portrait: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
  story: { width: 1080, height: 1920 },
} as const;

export const TEMPLATE_INFO: Record<TemplateName, { label: string; usesBackground: boolean; description: string }> = {
  photo_headline: { label: "Photo + headline", usesBackground: true, description: "Full-bleed photo/illustration, headline, CTA and contact strip" },
  tip_card: { label: "Educational tip", usesBackground: false, description: "Brand-colour card with tip and up to 3 points" },
  admission_poster: { label: "Admission announcement", usesBackground: true, description: "Admissions banner with approved classes, CTA and phone" },
  festival: { label: "Festival greeting", usesBackground: true, description: "Greeting over festive artwork" },
  quote: { label: "Quote", usesBackground: false, description: "Quote with attribution" },
  achievement: { label: "Student achievement", usesBackground: true, description: "Celebration frame for approved achievements" },
  carousel_cover: { label: "Carousel cover", usesBackground: true, description: "First slide with swipe hint" },
  carousel_content: { label: "Carousel content", usesBackground: false, description: "Numbered content slide" },
  carousel_end: { label: "Carousel CTA", usesBackground: false, description: "Closing slide with CTA and contact" },
  story: { label: "Story / Reel frame", usesBackground: true, description: "9:16 frame with safe zones" },
};

const M = 72; // outer margin

function defs(b: BrandContext, s: Size): string {
  return `<defs>${SHADOW_DEF}
  <linearGradient id="fadeBottom" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#000" stop-opacity="0"/>
    <stop offset="0.45" stop-color="${b.primary}" stop-opacity="0.35"/>
    <stop offset="1" stop-color="${b.primary}" stop-opacity="0.95"/>
  </linearGradient>
  <linearGradient id="brandGrad" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${b.primary}"/>
    <stop offset="1" stop-color="${shade(b.primary, -0.35)}"/>
  </linearGradient>
  <radialGradient id="vignette" cx="0.5" cy="0.5" r="0.75">
    <stop offset="0.55" stop-color="#000" stop-opacity="0"/>
    <stop offset="1" stop-color="#000" stop-opacity="0.55"/>
  </radialGradient>
  <clipPath id="frame"><rect width="${s.width}" height="${s.height}"/></clipPath>
</defs>`;
}

export function shade(hex: string, pct: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h, 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(pct < 0 ? c * (1 + pct) : c + (255 - c) * pct)));
  const r = f((n >> 16) & 255), g = f((n >> 8) & 255), bl = f(n & 255);
  return `#${((r << 16) | (g << 8) | bl).toString(16).padStart(6, "0")}`;
}

/** Wordmark shown when no logo image is uploaded (logo image is composited separately when present). */
function wordmark(b: BrandContext, x: number, y: number, onDark: boolean): string {
  if (b.hasLogo) return "";
  const fg = onDark ? "#FFFFFF" : b.primary;
  const bg = onDark ? rgba("#000000", 0.25) : rgba("#FFFFFF", 0.85);
  const w = Math.max(360, b.schoolName.length * 22);
  return `<g><rect x="${x}" y="${y}" rx="30" width="${w}" height="60" fill="${bg}"/>
    <circle cx="${x + 30}" cy="${y + 30}" r="16" fill="${b.secondary}"/>
    <text x="${x + 58}" y="${y + 40}" font-family="${fontFamily(b.schoolName, b.latinFont, b.hindiFont)}" font-size="28" font-weight="700" fill="${fg}">${esc(b.schoolName)}</text></g>`;
}

function badge(text: string, x: number, y: number, b: BrandContext): string {
  const w = Math.round(text.length * 15 + 48);
  return `<g><rect x="${x}" y="${y}" rx="22" width="${w}" height="44" fill="${b.secondary}"/>
    <text x="${x + w / 2}" y="${y + 30}" text-anchor="middle" font-family="${fontFamily(text, b.latinFont, b.hindiFont)}" font-size="22" font-weight="700" letter-spacing="1.5" fill="${readableOn(b.secondary)}">${esc(text.toUpperCase())}</text></g>`;
}

function ctaPill(text: string, x: number, y: number, b: BrandContext, anchor: "start" | "middle" = "start"): { svg: string; h: number } {
  const size = 34;
  const w = Math.min(860, Math.round(text.length * size * 0.56 + 96));
  const left = anchor === "middle" ? x - w / 2 : x;
  return {
    svg: `<g><rect x="${left}" y="${y}" rx="38" width="${w}" height="76" fill="${b.secondary}"/>
      <text x="${left + w / 2}" y="${y + 50}" text-anchor="middle" font-family="${fontFamily(text, b.latinFont, b.hindiFont)}" font-size="${size}" font-weight="700" fill="${readableOn(b.secondary)}">${esc(text)}</text></g>`,
    h: 76,
  };
}

function contactStrip(b: BrandContext, s: Size, onDark = true): string {
  const parts = [b.footerText || b.schoolName, b.phone, b.website?.replace(/^https?:\/\//, "")].filter(Boolean).join("  •  ");
  const y = s.height - 64;
  const fg = onDark ? "#FFFFFF" : b.text;
  return `<rect x="0" y="${y - 6}" width="${s.width}" height="70" fill="${onDark ? rgba("#000000", 0.35) : rgba(b.primary, 0.08)}"/>
    <text x="${s.width / 2}" y="${y + 38}" text-anchor="middle" font-family="${fontFamily(parts, b.latinFont, b.hindiFont)}" font-size="26" font-weight="500" fill="${fg}">${esc(parts)}</text>`;
}

function wrapSvg(s: Size, b: BrandContext, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s.width}" height="${s.height}" viewBox="0 0 ${s.width} ${s.height}">${defs(b, s)}${body}</svg>`;
}

/** Decorative geometric pattern for solid-colour templates (deterministic). */
function pattern(s: Size, b: BrandContext): string {
  return `<circle cx="${s.width - 80}" cy="120" r="220" fill="${rgba(b.secondary, 0.16)}"/>
    <circle cx="60" cy="${s.height - 180}" r="160" fill="${rgba("#FFFFFF", 0.07)}"/>
    <circle cx="${s.width - 200}" cy="${s.height - 320}" r="70" fill="${rgba(b.accent, 0.25)}"/>
    <path d="M0 ${s.height * 0.62} Q ${s.width * 0.5} ${s.height * 0.52} ${s.width} ${s.height * 0.66} L ${s.width} ${s.height} L 0 ${s.height} Z" fill="${rgba("#FFFFFF", 0.05)}"/>`;
}

/** Background decoration for text cards; varies with the post's look so cards don't all match. */
function cardPattern(s: Size, b: BrandContext, layout: string, dark: boolean): string {
  const soft = dark ? rgba("#FFFFFF", 0.06) : rgba(b.primary, 0.06);
  switch (layout) {
    case "top":
    case "side": // dotted grid
      return Array.from({ length: 8 }, (_, r) => Array.from({ length: 6 }, (_, c2) => `<circle cx="${s.width - 330 + c2 * 52}" cy="${s.height - 520 + r * 52}" r="5" fill="${rgba(b.secondary, dark ? 0.35 : 0.5)}"/>`).join("")).join("");
    case "panel":
    case "card": // corner block and thin frame
      return `<rect x="${s.width - 260}" y="0" width="260" height="260" fill="${rgba(b.secondary, dark ? 0.18 : 0.3)}"/>
        <rect x="36" y="36" width="${s.width - 72}" height="${s.height - 72}" fill="none" stroke="${soft}" stroke-width="3"/>`;
    case "centered": // diagonal stripes
      return Array.from({ length: 7 }, (_, i) => `<rect x="${s.width - 120 + i * 40}" y="-40" width="14" height="${s.height * 0.5}" fill="${rgba(b.secondary, 0.22)}" transform="rotate(30 ${s.width} 0)"/>`).join("");
    default:
      return pattern(s, b);
  }
}

/** Small, legible corner note (top-right) for AI-generated or stock backgrounds. */
export function imageNoteSvg(note: string, s: Size, b: BrandContext, corner: "tr" | "tl" | "br" = "tr"): string {
  const size = 20;
  const w = Math.round(note.length * size * 0.55 + 28);
  const x = corner === "tl" ? M - 20 : s.width - M - w + 20;
  const y = corner === "br" ? s.height - (s.height >= 1900 ? 330 : 40) - 30 : s.height >= 1900 ? 232 : 40;
  return `<g><rect x="${x}" y="${y}" rx="15" width="${w}" height="30" fill="${rgba("#000000", 0.38)}"/>
    <text x="${x + w / 2}" y="${y + 21}" text-anchor="middle" font-family="${fontFamily(note, b.latinFont, b.hindiFont)}" font-size="${size}" font-weight="500" fill="#FFFFFF" fill-opacity="0.92">${esc(note)}</text></g>`;
}

export function renderTemplateSvg(name: TemplateName, s: Size, d: TemplateData, b: BrandContext): string {
  const W = s.width - M * 2;
  const fam = (t: string) => fontFamily(t, b.latinFont, b.hindiFont);
  void fam;
  switch (name) {
    case "photo_headline":
    case "carousel_cover":
    case "story": {
      const look = d.look ?? DEFAULT_LOOK;
      return wrapSvg(s, b, photoLayoutSvg(s, d, b, look, { swipe: name === "carousel_cover" && d.swipeHint }));
    }
    case "tip_card":
    case "carousel_content": {
      const look = d.look ?? DEFAULT_LOOK;
      const cc = cardColours(look.tone, b);
      const hf = headFont(look, d.headline, b);
      const headline = hf.upper ? d.headline.toUpperCase() : d.headline;
      let body = `<defs><linearGradient id="cardGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${cc.bg}"/><stop offset="1" stop-color="${cc.bg2}"/></linearGradient></defs>
        <rect width="${s.width}" height="${s.height}" fill="url(#cardGrad)"/>${cardPattern(s, b, look.layout, cc.dark)}`;
      body += wordmark(b, M, M, cc.dark);
      let y = M + 120;
      if (name === "carousel_content" && d.slideNumber) {
        body += `<text x="${M}" y="${y + 120}" font-family="'Noto Serif Display', serif" font-size="150" font-weight="700" fill="${cc.accent}">${String(d.slideNumber).padStart(2, "0")}</text>`;
        y += 170;
      } else if (d.label) {
        body += `<text x="${M}" y="${y + 26}" font-family="${fontFamily(d.label, b.latinFont, b.hindiFont)}" font-size="24" font-weight="700" letter-spacing="4" fill="${cc.accent}">${esc(/[ऀ-ॿ]/.test(d.label) ? d.label : d.label.toUpperCase())}</text>
          <rect x="${M}" y="${y + 46}" width="90" height="6" fill="${cc.accent}"/>`;
        y += 84;
      }
      const head = textBlock({ text: headline, x: M, y, maxWidth: W, maxLines: 4, maxSize: Math.round(76 * look.scale), minSize: 46, color: cc.fg, weight: hf.weight, lineHeight: 1.12, family: hf.family });
      body += head.svg;
      y += head.height + 30;
      if (d.subtext) {
        const sub = textBlock({ text: d.subtext, x: M, y, maxWidth: W, maxLines: 5, maxSize: 40, minSize: 28, color: cc.muted, weight: 400, lineHeight: 1.35, family: fam(d.subtext) });
        body += sub.svg;
        y += sub.height + 24;
      }
      for (const bullet of (d.bullets ?? []).slice(0, 4)) {
        body += `<rect x="${M + 4}" y="${y + 16}" width="18" height="18" rx="${look.type === "serif" ? 9 : 3}" fill="${cc.accent}"/>`;
        const bl = textBlock({ text: bullet, x: M + 46, y, maxWidth: W - 46, maxLines: 2, maxSize: 36, minSize: 26, color: cc.fg, weight: 500, lineHeight: 1.3, family: fam(bullet) });
        body += bl.svg;
        y += bl.height + 18;
      }
      if (name === "tip_card" && d.cta) body += ctaPill(d.cta, M, Math.min(y + 16, s.height - 260), { ...b, secondary: cc.accent }).svg;
      if (d.slideTotal && d.slideNumber) {
        body += `<text x="${s.width - M}" y="${s.height - 110}" text-anchor="end" font-family="Noto Sans" font-size="28" fill="${cc.muted}">${d.slideNumber}/${d.slideTotal}  →</text>`;
      }
      body += contactStrip(b, s, cc.dark);
      return wrapSvg(s, b, body);
    }
    case "carousel_end": {
      const look = d.look ?? DEFAULT_LOOK;
      const cc = cardColours(look.tone === "warm" ? "brand" : look.tone, b);
      const hf = headFont(look, d.headline, b);
      let body = `<rect width="${s.width}" height="${s.height}" fill="${look.tone === "warm" ? "#FBF5EA" : b.background}"/>
        <rect x="0" y="0" width="${s.width}" height="${s.height * 0.42}" fill="${cc.bg}"/>
        <rect x="0" y="${s.height * 0.42}" width="${s.width}" height="10" fill="${b.secondary}"/>${wordmark(b, M, M, true)}`;
      const head = textBlock({ text: hf.upper ? d.headline.toUpperCase() : d.headline, x: s.width / 2, y: s.height * 0.16, maxWidth: W, maxLines: 3, maxSize: 72, minSize: 44, color: "#FFFFFF", weight: hf.weight, anchor: "middle", family: hf.family });
      body += head.svg;
      let y = s.height * 0.5;
      if (d.subtext) {
        const sub = textBlock({ text: d.subtext, x: s.width / 2, y, maxWidth: W, maxLines: 4, maxSize: 40, minSize: 28, color: b.text, anchor: "middle", lineHeight: 1.35, family: fam(d.subtext) });
        body += sub.svg;
        y += sub.height + 40;
      }
      if (d.cta) body += ctaPill(d.cta, s.width / 2, y, b, "middle").svg;
      body += contactStrip(b, s, false);
      return wrapSvg(s, b, body);
    }
    case "admission_poster": {
      let body = `<rect y="${s.height * 0.42}" width="${s.width}" height="${s.height * 0.58}" fill="${b.primary}"/>
        <path d="M0 ${s.height * 0.40} L ${s.width} ${s.height * 0.34} L ${s.width} ${s.height * 0.46} L 0 ${s.height * 0.50} Z" fill="${b.secondary}"/>
        <text x="${s.width / 2}" y="${s.height * 0.445}" text-anchor="middle" font-family="Noto Sans" font-size="64" font-weight="900" letter-spacing="4" fill="${readableOn(b.secondary)}" transform="rotate(-3 ${s.width / 2} ${s.height * 0.43})">ADMISSIONS OPEN${d.academicYear ? ` ${esc(d.academicYear)}` : ""}</text>`;
      body += wordmark(b, M, M, true);
      let y = s.height * 0.53;
      const head = textBlock({ text: d.headline, x: s.width / 2, y, maxWidth: W, maxLines: 2, maxSize: 60, minSize: 40, color: "#FFFFFF", weight: 800, anchor: "middle", family: fam(d.headline) });
      body += head.svg;
      y += head.height + 24;
      const classes = (d.classes ?? []).slice(0, 12);
      if (classes.length) {
        const chipW = 150, chipH = 56, gap = 16;
        const perRow = Math.min(classes.length, 6);
        const rowW = perRow * chipW + (perRow - 1) * gap;
        classes.forEach((c, i) => {
          const row = Math.floor(i / perRow);
          const col = i % perRow;
          const x = (s.width - rowW) / 2 + col * (chipW + gap);
          const cy = y + row * (chipH + gap);
          body += `<rect x="${x}" y="${cy}" rx="28" width="${chipW}" height="${chipH}" fill="${rgba("#FFFFFF", 0.14)}" stroke="${rgba("#FFFFFF", 0.5)}"/>
            <text x="${x + chipW / 2}" y="${cy + 37}" text-anchor="middle" font-family="${fam(c)}" font-size="26" font-weight="700" fill="#FFFFFF">${esc(c)}</text>`;
        });
        y += Math.ceil(classes.length / perRow) * (chipH + gap) + 16;
      }
      if (d.subtext) {
        const sub = textBlock({ text: d.subtext, x: s.width / 2, y, maxWidth: W, maxLines: 2, maxSize: 34, minSize: 26, color: rgba("#FFFFFF", 0.9), anchor: "middle", family: fam(d.subtext) });
        body += sub.svg;
        y += sub.height + 20;
      }
      if (d.cta) body += ctaPill(d.cta, s.width / 2, Math.min(y, s.height - 200), b, "middle").svg;
      body += contactStrip(b, s, true);
      return wrapSvg(s, b, body);
    }
    case "festival": {
      let body = `<rect width="${s.width}" height="${s.height}" fill="url(#vignette)"/>
        <rect x="${M / 2}" y="${M / 2}" width="${s.width - M}" height="${s.height - M}" rx="24" fill="none" stroke="${b.secondary}" stroke-width="6"/>`;
      body += wordmark(b, M, M, true);
      const head = textBlock({ text: d.headline, x: s.width / 2, y: s.height * 0.38, maxWidth: W - 40, maxLines: 3, maxSize: 96, minSize: 56, color: "#FFFFFF", weight: 800, anchor: "middle", shadow: true, family: fam(d.headline) });
      body += head.svg;
      if (d.subtext) {
        body += textBlock({ text: d.subtext, x: s.width / 2, y: s.height * 0.38 + head.height + 24, maxWidth: W - 60, maxLines: 3, maxSize: 40, minSize: 28, color: "#FFFFFF", anchor: "middle", shadow: true, family: fam(d.subtext) }).svg;
      }
      body += `<text x="${s.width / 2}" y="${s.height - 150}" text-anchor="middle" font-family="${fam(b.schoolName)}" font-size="36" font-weight="700" fill="#FFFFFF" filter="url(#shadow)">— ${esc(b.schoolName)} family</text>`;
      body += contactStrip(b, s, true);
      return wrapSvg(s, b, body);
    }
    case "quote": {
      let body = `<rect width="${s.width}" height="${s.height}" fill="${b.background}"/>
        <rect x="0" y="0" width="24" height="${s.height}" fill="${b.primary}"/>
        <text x="${M}" y="${M + 230}" font-family="Noto Serif" font-size="320" font-weight="700" fill="${rgba(b.secondary, 0.55)}">“</text>`;
      body += wordmark(b, s.width - 460, M, false);
      const q = textBlock({ text: d.headline, x: M + 20, y: s.height * 0.3, maxWidth: W - 40, maxLines: 6, maxSize: 64, minSize: 38, color: b.text, weight: 600, lineHeight: 1.3, family: d.headline.match(/[ऀ-ॿ]/) ? fam(d.headline) : "'Noto Serif', serif" });
      body += q.svg;
      if (d.attribution) body += `<text x="${M + 20}" y="${s.height * 0.3 + q.height + 70}" font-family="${fam(d.attribution)}" font-size="34" font-weight="700" fill="${b.primary}">— ${esc(d.attribution)}</text>`;
      body += contactStrip(b, s, false);
      return wrapSvg(s, b, body);
    }
    case "achievement": {
      let body = `<rect width="${s.width}" height="${s.height}" fill="url(#vignette)"/>
        <rect x="0" y="${s.height * 0.58}" width="${s.width}" height="${s.height * 0.42}" fill="${rgba(b.primary, 0.92)}"/>`;
      // Confetti (deterministic)
      for (let i = 0; i < 26; i++) {
        const x = (i * 397) % s.width, y = (i * 211) % (s.height * 0.5);
        body += `<rect x="${x}" y="${y}" width="14" height="28" rx="4" fill="${[b.secondary, b.accent, "#FFFFFF"][i % 3]}" opacity="0.85" transform="rotate(${(i * 37) % 90} ${x} ${y})"/>`;
      }
      body += wordmark(b, M, M, true);
      if (d.label) body += badge(d.label, M, s.height * 0.58 + 40, b);
      const head = textBlock({ text: d.headline, x: M, y: s.height * 0.58 + 110, maxWidth: W, maxLines: 3, maxSize: 70, minSize: 44, color: "#FFFFFF", weight: 800, family: fam(d.headline) });
      body += head.svg;
      if (d.subtext) body += textBlock({ text: d.subtext, x: M, y: s.height * 0.58 + 120 + head.height, maxWidth: W, maxLines: 3, maxSize: 36, minSize: 26, color: rgba("#FFFFFF", 0.9), family: fam(d.subtext) }).svg;
      body += contactStrip(b, s, true);
      return wrapSvg(s, b, body);
    }
  }
}
