import sharp, { type Sharp, type OverlayOptions } from "sharp";
import { prisma } from "../lib/db.js";
import { readMedia } from "../lib/storage.js";
import { imageNoteSvg, renderTemplateSvg, TEMPLATE_INFO, type BrandContext, type Size, type TemplateData, type TemplateName } from "./templates.js";
import { renderIllustration } from "./illustration.js";

export async function loadBrandContext(): Promise<BrandContext & { logo?: Buffer }> {
  const [brand, school] = await Promise.all([
    prisma.brandKit.findUnique({ where: { id: "brand" } }),
    prisma.schoolProfile.findUnique({ where: { id: "school" } }),
  ]);
  let logo: Buffer | undefined;
  if (brand?.logoAssetId) {
    const asset = await prisma.mediaAsset.findUnique({ where: { id: brand.logoAssetId } });
    if (asset) logo = await readMedia(asset).catch(() => undefined);
  }
  return {
    primary: brand?.primaryColor ?? "#0B3D91",
    secondary: brand?.secondaryColor ?? "#F2A900",
    accent: brand?.accentColor ?? "#C8102E",
    background: brand?.backgroundColor ?? "#FFFFFF",
    text: brand?.textColor ?? "#14213D",
    schoolName: school?.name ?? "PM Modern Academy",
    tagline: brand?.tagline,
    phone: school?.phone,
    website: school?.website,
    footerText: brand?.footerText,
    hasLogo: !!logo,
    latinFont: brand?.bodyFont ?? "Noto Sans",
    hindiFont: brand?.hindiFont ?? "Noto Sans Devanagari",
    logo,
  };
}

export interface RenderInput {
  template: TemplateName;
  size: Size;
  data: TemplateData;
  background?: Buffer;
  brand?: BrandContext & { logo?: Buffer };
  seed?: number;
}

/**
 * Deterministic compositor: artwork (AI image or brand illustration) + SVG text layer + logo.
 * All text is rendered by librsvg with bundled Noto fonts — never by the image model.
 * Output is JPEG (Instagram requires JPEG for image posts).
 */
export async function renderCreative(input: RenderInput): Promise<Buffer> {
  const brand = input.brand ?? (await loadBrandContext());
  const { width, height } = input.size;
  const info = TEMPLATE_INFO[input.template];
  let base: Sharp;
  if (info.usesBackground) {
    const bg = input.background ?? (await renderIllustration({ width, height, brand, seed: input.seed ?? 1, theme: input.data.label }));
    base = sharp(bg).resize(width, height, { fit: "cover", position: "attention" });
  } else {
    base = sharp({ create: { width, height, channels: 3, background: brand.background } });
  }
  let svg = renderTemplateSvg(input.template, input.size, input.data, brand);
  if (info.usesBackground && input.background && input.data.imageNote) {
    svg = svg.replace(/<\/svg>\s*$/, `${imageNoteSvg(input.data.imageNote, input.size, brand)}</svg>`);
  }
  const layers: OverlayOptions[] = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (brand.logo) {
    const logoH = height >= 1900 ? 130 : 110;
    const logo = await sharp(brand.logo).resize({ height: logoH, width: 420, fit: "inside" }).png().toBuffer();
    const top = height >= 1900 ? 210 : 60;
    layers.push({ input: logo, top, left: input.template === "quote" ? width - 72 - (await sharp(logo).metadata()).width! : 60 });
  }
  return base.composite(layers).flatten({ background: "#ffffff" }).jpeg({ quality: 90, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
}

/** Transparent PNG with only the template's text, gradient and logo — laid over moving footage in Reels. */
export async function renderOverlayPng(input: Omit<RenderInput, "background">): Promise<Buffer> {
  const brand = input.brand ?? (await loadBrandContext());
  const { width, height } = input.size;
  let svg = renderTemplateSvg(input.template, input.size, input.data, brand);
  if (input.data.imageNote) svg = svg.replace(/<\/svg>\s*$/, `${imageNoteSvg(input.data.imageNote, input.size, brand)}</svg>`);
  const layers: OverlayOptions[] = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (brand.logo) {
    const logoH = height >= 1900 ? 130 : 110;
    const logo = await sharp(brand.logo).resize({ height: logoH, width: 420, fit: "inside" }).png().toBuffer();
    layers.push({ input: logo, top: height >= 1900 ? 210 : 60, left: 60 });
  }
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer();
}
