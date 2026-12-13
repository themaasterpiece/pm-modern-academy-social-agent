export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

const seg = new Intl.Segmenter("en", { granularity: "grapheme" });
const DEVANAGARI = /[ऀ-ॿ]/;

/** Approximate rendered width of text in em units (Noto Sans, bold ≈ +6%). */
export function textWidthEm(text: string, bold = false): number {
  let w = 0;
  for (const { segment } of seg.segment(text)) {
    if (DEVANAGARI.test(segment)) w += 0.8;
    else if (/[A-Z]/.test(segment)) w += 0.66;
    else if (/[mwMW]/.test(segment)) w += 0.85;
    else if (/[iljI.,:;'!|]/.test(segment)) w += 0.28;
    else if (segment === " ") w += 0.26;
    else if (/[0-9]/.test(segment)) w += 0.57;
    else w += 0.54;
  }
  return bold ? w * 1.06 : w;
}

/** Greedy word wrap into lines that fit maxWidth px at fontSize. */
export function wrap(text: string, fontSize: number, maxWidth: number, bold = false): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (textWidthEm(candidate, bold) * fontSize <= maxWidth || !line) line = candidate;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Find the largest font size (step 2px) so that text fits in maxLines within maxWidth. */
export function fit(text: string, opts: { maxWidth: number; maxLines: number; maxSize: number; minSize: number; bold?: boolean }): { size: number; lines: string[] } {
  for (let size = opts.maxSize; size >= opts.minSize; size -= 2) {
    const lines = wrap(text, size, opts.maxWidth, opts.bold);
    if (lines.length <= opts.maxLines && lines.every((l) => textWidthEm(l, opts.bold) * size <= opts.maxWidth)) return { size, lines };
  }
  const lines = wrap(text, opts.minSize, opts.maxWidth, opts.bold);
  return { size: opts.minSize, lines: lines.slice(0, opts.maxLines) };
}

export function fontFamily(text: string, latin = "Noto Sans", hindi = "Noto Sans Devanagari"): string {
  return DEVANAGARI.test(text) ? `'${hindi}', '${latin}', sans-serif` : `'${latin}', '${hindi}', sans-serif`;
}

/** Multi-line <text> block. anchor: start | middle | end. Returns svg + total height. */
export function textBlock(o: {
  text: string; x: number; y: number; maxWidth: number; maxLines: number; maxSize: number; minSize: number;
  color: string; weight?: number; anchor?: "start" | "middle" | "end"; lineHeight?: number; family?: string; shadow?: boolean;
}): { svg: string; height: number; size: number } {
  const bold = (o.weight ?? 400) >= 600;
  const { size, lines } = fit(o.text, { maxWidth: o.maxWidth, maxLines: o.maxLines, maxSize: o.maxSize, minSize: o.minSize, bold });
  const lh = size * (o.lineHeight ?? 1.2);
  const family = o.family ?? fontFamily(o.text);
  const tspans = lines.map((l, i) => `<tspan x="${o.x}" dy="${i === 0 ? 0 : lh}">${esc(l)}</tspan>`).join("");
  const filter = o.shadow ? ` filter="url(#shadow)"` : "";
  const svg = `<text x="${o.x}" y="${o.y + size}" font-family="${family}" font-size="${size}" font-weight="${o.weight ?? 400}" fill="${o.color}" text-anchor="${o.anchor ?? "start"}"${filter}>${tspans}</text>`;
  return { svg, height: lh * (lines.length - 1) + size * 1.25, size };
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

/** Relative luminance → choose readable text colour. */
export function readableOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.4 ? "#14213D" : "#FFFFFF";
}

export const SHADOW_DEF = `<filter id="shadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="3" stdDeviation="6" flood-color="#000" flood-opacity="0.45"/></filter>`;
