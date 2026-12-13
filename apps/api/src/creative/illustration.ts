import sharp from "sharp";
import { rgba } from "./svg.js";
import { shade, type BrandContext } from "./templates.js";
import type { BinaryResult, ImageProvider, ImageRequest } from "../ai/types.js";

/** Mulberry32 PRNG — deterministic artwork per seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ICONS = {
  book: (x: number, y: number, s: number, c: string) =>
    `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${c}" stroke-width="5" stroke-linejoin="round"><path d="M0 10 Q30 0 60 10 L60 80 Q30 70 0 80 Z"/><path d="M60 10 Q90 0 120 10 L120 80 Q90 70 60 80"/></g>`,
  pencil: (x: number, y: number, s: number, c: string) =>
    `<g transform="translate(${x} ${y}) scale(${s}) rotate(-35)" fill="none" stroke="${c}" stroke-width="5"><rect x="0" y="0" width="22" height="110" rx="3"/><path d="M0 110 L11 135 L22 110"/></g>`,
  star: (x: number, y: number, s: number, c: string) =>
    `<g transform="translate(${x} ${y}) scale(${s})" fill="${c}"><path d="M30 0 L38 22 L60 22 L42 36 L49 58 L30 44 L11 58 L18 36 L0 22 L22 22 Z"/></g>`,
  atom: (x: number, y: number, s: number, c: string) =>
    `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${c}" stroke-width="4"><ellipse cx="50" cy="50" rx="48" ry="18"/><ellipse cx="50" cy="50" rx="48" ry="18" transform="rotate(60 50 50)"/><ellipse cx="50" cy="50" rx="48" ry="18" transform="rotate(-60 50 50)"/><circle cx="50" cy="50" r="6" fill="${c}"/></g>`,
  cap: (x: number, y: number, s: number, c: string) =>
    `<g transform="translate(${x} ${y}) scale(${s})" fill="${c}"><path d="M0 30 L60 0 L120 30 L60 60 Z"/><path d="M25 45 L25 70 Q60 90 95 70 L95 45 L60 62 Z" opacity="0.8"/></g>`,
  diya: (x: number, y: number, s: number, c: string) =>
    `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 40 Q50 80 100 40 Z" fill="${c}"/><path d="M50 38 Q38 18 50 0 Q62 18 50 38" fill="#FFB703"/></g>`,
};

/**
 * Free, offline "illustration" generator used when no AI image provider is configured.
 * Produces brand-coloured abstract educational artwork (never photo-realistic, so it can't be mistaken for real students).
 */
export async function renderIllustration(o: { width: number; height: number; brand: Pick<BrandContext, "primary" | "secondary" | "accent">; seed: number; theme?: string }): Promise<Buffer> {
  const r = rng(o.seed);
  const { width: w, height: h, brand: b } = o;
  const festive = /festival|diwali|chhath|holi|greeting|celebrat/i.test(o.theme ?? "");
  let shapes = "";
  for (let i = 0; i < 9; i++) {
    const cx = r() * w, cy = r() * h, rad = 80 + r() * 320;
    const color = [b.secondary, b.accent, "#FFFFFF", shade(b.primary, 0.3)][i % 4];
    shapes += `<circle cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" r="${rad.toFixed(0)}" fill="${rgba(color, 0.08 + r() * 0.14)}"/>`;
  }
  const iconKeys = festive ? (["diya", "star", "diya", "star"] as const) : (["book", "pencil", "atom", "cap", "star"] as const);
  for (let i = 0; i < 10; i++) {
    const key = iconKeys[Math.floor(r() * iconKeys.length)];
    shapes += ICONS[key](r() * (w - 150), r() * (h * 0.55), 0.8 + r() * 1.4, rgba("#FFFFFF", 0.18 + r() * 0.2));
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="${(0.3 + r() * 0.7).toFixed(2)}" y2="1">
      <stop offset="0" stop-color="${shade(b.primary, 0.15)}"/><stop offset="1" stop-color="${shade(b.primary, -0.45)}"/></linearGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#g)"/>${shapes}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export const localRenderImageProvider: ImageProvider = {
  name: "local_render",
  async generate(req: ImageRequest): Promise<BinaryResult> {
    const seed = req.seed ?? [...req.prompt].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    const data = await renderIllustration({ width: req.width, height: req.height, brand: { primary: "#0B3D91", secondary: "#F2A900", accent: "#C8102E" }, seed, theme: req.prompt });
    return { data, mimeType: "image/png", model: "brand-illustration-v1", costUsd: 0 };
  },
};
