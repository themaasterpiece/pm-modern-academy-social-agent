import type { ContentCategory } from "../generated/prisma/client.js";

/**
 * Art direction: turns a short scene idea ("students doing a science experiment") into a brief that a
 * photographer would recognise, so AI images look like editorial photographs of a real Bihar school
 * rather than generic AI art. It also produces short stock-search queries for Pexels/Pixabay.
 *
 * Rules that are always applied:
 * - no text/logos in the picture (all text is drawn by our own templates);
 * - calm negative space where the template puts its headline;
 * - children are never the sharp, identifiable centre of an AI image: they are seen from behind,
 *   in soft focus, or as hands-and-materials details. This keeps AI images honest (illustrative)
 *   and avoids fake "portraits" of students who do not exist.
 */

export type Layout = "portrait" | "story" | "square";

export interface ArtBrief {
  prompt: string;
  negativePrompt: string;
  /** Short English search queries, most specific first. */
  stockQueries: string[];
  shot: string;
}

const SHOTS = [
  "medium shot at eye level, 35mm lens",
  "wide environmental shot, 24mm lens, showing the space",
  "close-up detail of hands and materials, 85mm lens, shallow depth of field",
  "over-the-shoulder shot from behind the students, 50mm lens",
  "candid side-angle shot, 50mm lens, background softly out of focus",
];

const LIGHT = [
  "soft morning window light",
  "warm late-afternoon golden light",
  "bright, even overcast daylight",
  "gentle diffused classroom light from tall windows",
];

const CATEGORY_MOOD: Record<ContentCategory, string> = {
  ACADEMIC: "focused, curious and calm",
  SCHOOL_LIFE: "lively, joyful and natural",
  PARENT_TRUST: "warm, reassuring and caring",
  ADMISSIONS: "welcoming, bright and hopeful",
  PARENT_EDUCATION: "warm, homely and relaxed",
  ACHIEVEMENT: "proud, celebratory but understated",
  LOCAL: "rooted, authentic and community-minded",
  BRAND: "confident, clean and premium",
};

// Every query names India: stock libraries otherwise return mostly Western or East Asian pictures.
// Results are also filtered by their tags (stock.ts, indianOnly), so a query only needs to find candidates.
const CATEGORY_QUERY: Record<ContentCategory, string[]> = {
  ACADEMIC: ["indian students classroom", "india school students studying", "indian school girl writing"],
  SCHOOL_LIFE: ["indian school children", "india school uniform children", "indian children playing"],
  PARENT_TRUST: ["indian teacher student", "india teacher classroom", "indian school teacher"],
  ADMISSIONS: ["indian school children", "india school uniform", "indian school building"],
  PARENT_EDUCATION: ["indian mother child", "indian family child reading", "india child homework"],
  ACHIEVEMENT: ["indian student trophy", "india school prize", "indian students celebrating"],
  LOCAL: ["bihar india", "gaya bihar", "india village school"],
  BRAND: ["indian school children", "india school classroom", "indian students books"],
};

/** Ordered keyword → stock query rules (first matches win). */
const QUERY_RULES: [RegExp, string][] = [
  [/chemistry|lab coat|laboratory|\blab\b/i, "indian students science lab"],
  [/experiment|science/i, "indian students science"],
  [/solar system|planet|astronom/i, "indian children science model"],
  [/math|board|blackboard|chalk/i, "india classroom blackboard"],
  [/library|shelves/i, "indian students library"],
  [/read(ing)?|book/i, "indian child reading book"],
  [/paint|draw|art room|colour|color/i, "indian children drawing"],
  [/music|danc|stage/i, "indian children dance"],
  [/cricket/i, "indian children cricket"],
  [/playground|sport|running|play|football/i, "indian children playing"],
  [/assembly|courtyard|rows/i, "india school assembly"],
  [/tiffin|lunch|meal|food/i, "indian tiffin lunch box"],
  [/market/i, "indian market father daughter"],
  [/study|desk|lamp|homework|revis/i, "indian student studying"],
  [/mother|father|parent|family/i, "indian parent child"],
  [/gate|safety|guiding/i, "indian school children walking"],
  [/teacher.*(help|individual)|individual/i, "indian teacher helping student"],
  [/meeting|ptm/i, "indian parents teacher"],
  [/festival|diya|rangoli|holi|diwali|chhath/i, "indian festival diya"],
  [/present(ing)?|speak/i, "indian student speaking"],
];

const COLOUR_NAMES: [string, [number, number, number]][] = [
  ["navy blue", [11, 61, 145]], ["royal blue", [40, 90, 200]], ["sky blue", [120, 180, 230]],
  ["saffron yellow", [242, 169, 0]], ["mustard", [200, 160, 40]], ["crimson red", [200, 16, 46]],
  ["maroon", [120, 20, 40]], ["forest green", [30, 110, 60]], ["teal", [0, 128, 128]],
  ["orange", [240, 120, 30]], ["purple", [110, 50, 150]], ["white", [245, 245, 245]], ["grey", [128, 128, 128]],
];

export function colourName(hex: string): string {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  if (Number.isNaN(n)) return "navy blue";
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  let best = COLOUR_NAMES[0];
  let bestD = Infinity;
  for (const c of COLOUR_NAMES) {
    const d = c[1].reduce((s, v, i) => s + (v - rgb[i]) ** 2, 0);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best[0];
}

/** Remove phrasing that pushes image models towards sharp, posed faces of children. */
function softenSubject(scene: string): string {
  return scene
    .replace(/\b(confidently|smiling at (the )?camera|looking at (the )?camera|posing)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/[.\s]+$/, "");
}

const NEGATIVE =
  "text, letters, words, numbers, captions, logos, watermarks, signage, posters with writing, floating icons, holograms, glowing brains, lightbulbs, " +
  "plastic skin, waxy faces, extra fingers, distorted hands, crossed eyes, uncanny faces, close-up portraits of children, posed stock smiles, " +
  "oversaturated colours, HDR, cartoon, 3D render, illustration, Western classroom, European or East Asian people, snow, studio backdrop, blurry, low resolution";

export function artDirection(input: {
  scene: string;
  category: ContentCategory;
  layout: Layout;
  seed: number;
  brandPrimary?: string;
  brandSecondary?: string;
}): ArtBrief {
  const seed = Math.abs(input.seed | 0);
  const shot = SHOTS[seed % SHOTS.length];
  const light = LIGHT[(seed >> 3) % LIGHT.length];
  const mood = CATEGORY_MOOD[input.category];
  const scene = softenSubject(input.scene) || "an Indian CBSE school classroom";
  const people = /student|child|children|girl|boy|teacher|parent|mother|father|family|class/i.test(scene);
  const accent = `${colourName(input.brandPrimary ?? "#0B3D91")} and ${colourName(input.brandSecondary ?? "#F2A900")}`;
  const space =
    input.layout === "story"
      ? "vertical 9:16 frame; main subject in the upper-middle; the lower 40% is calm and uncluttered (soft floor, wall or out-of-focus background) for a headline"
      : input.layout === "square"
        ? "square frame; subject slightly off-centre; one calm area of negative space for a headline"
        : "vertical 4:5 frame; subject in the upper two-thirds; calm, uncluttered lower third for a headline";

  const prompt = [
    `Editorial documentary photograph: ${scene}, in a real CBSE school in Gaya, Bihar, India`,
    `${shot}, ${light}, natural true-to-life colours, gentle contrast, subtle film grain, authentic textures`,
    `mood: ${mood}`,
    people
      ? "all people are Indian (South Asian, brown skin, black hair), the way a real school in Bihar looks; children appear naturally — seen from behind, side-on, or softly out of focus, or shown through their hands and work; no child faces in sharp close-up; neat Indian school uniforms (shirt with tie or salwar-kurta, two plaits with ribbons for girls); real proportions"
      : "",
    `small, natural touches of ${accent} in uniforms, props or decor (no logos)`,
    space,
    "simple, tidy Indian setting: painted walls, wooden desks, ceiling fans, sunlight; modest and realistic, not luxurious",
    "absolutely no text, letters, numbers, signs or logos anywhere in the image",
  ].filter(Boolean).join(". ") + ".";

  const queries: string[] = [];
  for (const [re, q] of QUERY_RULES) {
    if (re.test(input.scene)) { queries.push(q); if (queries.length >= 2) break; }
  }
  // Generic category searches ("children playing" for School life) only when the scene itself gave nothing to
  // search for; otherwise a science scene could end up with playground footage. When the scene's own searches
  // run dry, the AI image (which follows the scene exactly) is used instead.
  if (!queries.length) for (const q of CATEGORY_QUERY[input.category]) if (!queries.includes(q)) queries.push(q);

  return { prompt, negativePrompt: NEGATIVE, stockQueries: queries.slice(0, 4), shot };
}
