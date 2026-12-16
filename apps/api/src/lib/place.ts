import { prisma } from "./db.js";
import type { SchoolProfile } from "../generated/prisma/client.js";

/**
 * The prompts, topics and templates were written for the first organization (PM Modern Academy, Ashok Nagar,
 * Gaya, Bihar). For any other organization, localize() swaps those names for the organization's own school
 * profile, so a school in Patna never gets "Gaya parents" copy. For PM Modern Academy it changes nothing.
 */
type Place = Pick<SchoolProfile, "name" | "locality" | "city" | "state" | "pinCode" | "board"> | null | undefined;

const isOriginal = (s: Place) => !s || ((s.city ?? "Gaya") === "Gaya" && (s.name ?? "PM Modern Academy") === "PM Modern Academy");

export function localize(text: string, s: Place): string {
  if (!text || isOriginal(s)) return text;
  const city = s!.city?.trim() || "their town";
  const state = s!.state?.trim();
  const locality = s!.locality?.trim();
  let t = text
    .replace(/PM Modern Academy/g, s!.name)
    .replace(/\bPMMA\b/g, s!.name)
    .replace(/Ashok Nagar, Gaya, Bihar 823001/g, [locality, city, state, s!.pinCode].filter(Boolean).join(", "))
    .replace(/Ashok Nagar,?\s*/g, locality ? `${locality}, ` : "")
    .replace(/\b823001\b/g, s!.pinCode ?? "")
    .replace(/(?<!Bodh )\bGaya\b/g, city);
  if (state && state !== "Bihar") t = t.replace(/\bBihar\b/g, state);
  if (s!.board && s!.board !== "CBSE") t = t.replace(/\bCBSE\b/g, s!.board);
  return t;
}

/** localize() every string inside a plain object (topics, template copy). */
export function localizeDeep<T>(v: T, s: Place): T {
  if (isOriginal(s)) return v;
  if (typeof v === "string") return localize(v, s) as T;
  if (Array.isArray(v)) return v.map((x) => localizeDeep(x, s)) as T;
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, localizeDeep(x, s)])) as T;
  }
  return v;
}

export async function currentPlace(): Promise<Place> {
  return prisma.schoolProfile.findFirst({ select: { name: true, locality: true, city: true, state: true, pinCode: true, board: true } });
}

/** Topics that only make sense for the original school's town. */
export const LOCAL_ONLY_TOPICS = new Set(["gaya-heritage"]);
export const placeIsOriginal = isOriginal;
