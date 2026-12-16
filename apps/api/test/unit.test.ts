import { describe, expect, it } from "vitest";
import { encrypt, decrypt, mask, safeEqual, sha256 } from "../src/lib/crypto.js";
import { istToUtc, formatIst, istWeekday } from "../src/lib/time.js";
import { backoffMs } from "../src/scheduler/publisher.js";
import { pickCategory } from "../src/content/planner.js";
import { DEFAULT_SETTINGS } from "../src/lib/settings.js";
import { fit, textWidthEm } from "../src/creative/svg.js";
import { can, canAssignRole } from "../src/auth/permissions.js";
import { passwordProblems } from "../src/auth/password.js";
import { toStrictJsonSchema, extractJson } from "../src/ai/jsonSchema.js";
import { z } from "zod";

describe("crypto", () => {
  it("round-trips AES-256-GCM and uses a fresh IV each time", () => {
    const a = encrypt("secret-token");
    const b = encrypt("secret-token");
    expect(a).not.toEqual(b);
    expect(a.startsWith("v1:")).toBe(true);
    expect(decrypt(a)).toBe("secret-token");
  });
  it("rejects tampered ciphertext", () => {
    const parts = encrypt("hello").split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decrypt(parts.join(":"))).toThrow();
  });
  it("masks secrets", () => {
    expect(mask("sk-ant-api03-abcdefghijklmnop")).not.toContain("abcdefghij");
    expect(mask(null)).toBeNull();
  });
  it("compares in constant time", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(sha256("x")).toHaveLength(64);
  });
});

describe("time zone", () => {
  it("stores IST wall-clock times as UTC", () => {
    expect(istToUtc("2026-12-14", "07:30").toISOString()).toBe("2026-12-14T02:00:00.000Z");
    expect(istToUtc("2027-01-01", "00:15").toISOString()).toBe("2026-12-31T18:45:00.000Z");
  });
  it("formats UTC as IST", () => {
    expect(formatIst(new Date("2026-12-14T13:30:00Z"), "HH:mm")).toMatch(/^19:00/);
    expect(istWeekday(new Date("2026-12-13T19:00:00Z"))).toBe(1); // 00:30 Monday IST
  });
});

describe("retry backoff", () => {
  it("grows exponentially with jitter and caps at 60 minutes", () => {
    for (let i = 0; i < 20; i++) {
      const b1 = backoffMs(1), b3 = backoffMs(3), b20 = backoffMs(20);
      expect(b1).toBeGreaterThanOrEqual(54_000); expect(b1).toBeLessThanOrEqual(66_000);
      expect(b3).toBeGreaterThanOrEqual(216_000); expect(b3).toBeLessThanOrEqual(264_000);
      expect(b20).toBeLessThanOrEqual(3_960_000);
    }
  });
});

describe("content mix", () => {
  it("default mix matches the brief's groups", () => {
    const m = DEFAULT_SETTINGS.categoryMix;
    expect(m.PARENT_EDUCATION + m.ACADEMIC).toBe(25);
    expect(m.SCHOOL_LIFE).toBe(20);
    expect(m.PARENT_TRUST + m.BRAND).toBe(20);
    expect(m.ADMISSIONS).toBe(20);
    expect(m.LOCAL + m.ACHIEVEMENT).toBe(15);
  });
  it("converges on the target mix over many picks and avoids repeats", () => {
    const counts: Record<string, number> = {};
    let last: string | null = null;
    let repeats = 0;
    for (let i = 0; i < 200; i++) {
      const c = pickCategory(DEFAULT_SETTINGS.categoryMix, counts as never, last as never);
      if (c === last) repeats++;
      counts[c] = (counts[c] ?? 0) + 1;
      last = c;
    }
    expect(Math.abs(counts.SCHOOL_LIFE / 2 - 20)).toBeLessThan(3);
    expect(Math.abs(counts.ADMISSIONS / 2 - 20)).toBeLessThan(3);
    expect(repeats).toBe(0);
  });
});

describe("text layout", () => {
  it("shrinks and wraps text to fit", () => {
    const r = fit("A very long headline that certainly will not fit on one line at a large size", { maxWidth: 900, maxLines: 3, maxSize: 96, minSize: 40, bold: true });
    expect(r.lines.length).toBeLessThanOrEqual(3);
    for (const l of r.lines) expect(textWidthEm(l, true) * r.size).toBeLessThanOrEqual(900 * 1.02);
  });
  it("measures Devanagari by grapheme cluster", () => {
    expect(textWidthEm("पढ़ाई")).toBeGreaterThanOrEqual(2.4); // 3 graphemes × 0.8em
  });
});

describe("RBAC", () => {
  it("restricts roles", () => {
    expect(can("VIEWER", "content:edit")).toBe(false);
    expect(can("EDITOR", "content:approve")).toBe(false);
    expect(can("EDITOR", "publishing:stop")).toBe(true);
    expect(can("ADMIN", "providers:manage")).toBe(true);
    expect(canAssignRole("ADMIN", "OWNER")).toBe(false);
    expect(canAssignRole("OWNER", "OWNER")).toBe(true);
    expect(canAssignRole("EDITOR", "VIEWER")).toBe(false);
  });
  it("enforces password strength", () => {
    expect(passwordProblems("short")).not.toBeNull();
    expect(passwordProblems("Long-enough-Pass-2026")).toBeNull();
  });
});

describe("structured output helpers", () => {
  it("builds a strict JSON schema", () => {
    const s = toStrictJsonSchema(z.object({ a: z.string(), b: z.array(z.object({ c: z.number() })) })) as Record<string, unknown>;
    expect(s.additionalProperties).toBe(false);
  });
  it("extracts JSON from prose", () => {
    expect(extractJson('Here you go:\n```json\n{"x": 1}\n```')).toEqual({ x: 1 });
  });
});

describe("design variety and Indian context", async () => {
  const { looksIndian } = await import("../src/ai/providers/stock.js");
  const { pickLook, PHOTO_LAYOUTS } = await import("../src/creative/looks.js");
  it("keeps only Indian-context stock results", () => {
    expect(looksIndian("india, school, children, uniform")).toBe(true);
    expect(looksIndian("indian girl writing notebook")).toBe(true);
    expect(looksIndian("asian students, chinese, classroom")).toBe(false);
    expect(looksIndian("ballet, dancer, girl, india")).toBe(false);
    expect(looksIndian("school, children, classroom")).toBe(false);
  });
  it("varies the layout and avoids recently used ones", () => {
    const layouts = new Set(Array.from({ length: 40 }, (_, i) => pickLook(i * 97 + 3).layout));
    expect(layouts.size).toBe(PHOTO_LAYOUTS.length);
    for (let i = 0; i < 30; i++) expect(["classic", "top", "panel"]).not.toContain(pickLook(i, ["classic", "top", "panel"]).layout);
  });
});

describe("stock relevance", async () => {
  const { looksIndian } = await import("../src/ai/providers/stock.js");
  it("needs a subject word from the query and real photography", () => {
    expect(looksIndian("Indian flag, India, flag, tricolor, temple, sunset", "indian children dance")).toBe(false);
    expect(looksIndian("Shiva, Hindu deity, meditation, Indian mythology, digital art", "indian school children")).toBe(false);
    expect(looksIndian("baby, cute, portrait, child, indian, boy, kid", "indian mother child")).toBe(true);
    expect(looksIndian("india, kids, playing, cricket, street", "indian children playing")).toBe(true);
  });
});

describe("WhatsApp click-to-chat and Reel story", () => {
  it("builds wa.me links that open a chat with Hi", async () => {
    const { whatsappUrl } = await import("../src/analytics/links.js");
    expect(whatsappUrl("98765 43210")).toBe("https://wa.me/919876543210?text=Hi");
    expect(whatsappUrl("+91-98765-43210")).toBe("https://wa.me/919876543210?text=Hi");
    expect(whatsappUrl("098765 43210")).toBe("https://wa.me/919876543210?text=Hi");
    expect(whatsappUrl("12345")).toBeNull();
    expect(whatsappUrl(null)).toBeNull();
  });

  it("template Reels follow hook, context, steps, takeaway and CTA with different shots", async () => {
    const { templateCopy } = await import("../src/content/captions.js");
    const { TOPICS } = await import("../src/content/topics.js");
    const topic = Object.values(TOPICS).flat().find((t) => t.bullets?.length === 3)!;
    const copy = templateCopy({ category: "PARENTING_TIPS", format: "REEL", language: "en", seed: "x" } as never, topic, null);
    expect(copy.scenes.length).toBeGreaterThanOrEqual(6);
    expect(copy.scenes.at(-1)!.headline.length).toBeGreaterThan(0);
    expect(copy.scenes.at(-1)!.subtext).toBe("PM Modern Academy");
    expect(new Set(copy.scenes.map((s) => s.visualPrompt)).size).toBe(copy.scenes.length);
    expect(copy.voiceoverScript.split(/\s+/).length).toBeGreaterThan(25);
    expect(copy.voiceoverScript).toContain("PM Modern Academy");
  });

  it("sends the AI a story-arc brief for Reels", async () => {
    const { REEL_BRIEF } = await import("../src/content/captions.js");
    for (const beat of ["HOOK", "CONTEXT", "EXPLANATION", "TAKEAWAY", "CTA", "voiceoverScript"]) expect(REEL_BRIEF).toContain(beat);
  });
});

describe("localize (other organizations' towns)", async () => {
  const { localize } = await import("../src/lib/place.js");
  it("leaves PM Modern Academy prompts unchanged", () => {
    const t = "parents in Gaya, Bihar near Ashok Nagar; PM Modern Academy";
    expect(localize(t, { name: "PM Modern Academy", city: "Gaya", locality: "Ashok Nagar", state: "Bihar", pinCode: "823001", board: "CBSE" })).toBe(t);
  });
  it("swaps the school, town and state for another organization", () => {
    const out = localize("PM Modern Academy, a CBSE school in Ashok Nagar, Gaya, Bihar 823001. Gaya parents love Bodh Gaya.", { name: "Sunrise School", city: "Ranchi", locality: "Lalpur", state: "Jharkhand", pinCode: "834001", board: "ICSE" });
    expect(out).toBe("Sunrise School, a ICSE school in Lalpur, Ranchi, Jharkhand, 834001. Ranchi parents love Bodh Gaya.");
  });
});
