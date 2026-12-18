import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { parseSarasDetails, parseSarasList, socialLinks, matchScore } from "../src/research/lookup.js";
import { analysePixels, facebookPageRef, briefForPrompt } from "../src/research/media.js";
import { pickLook } from "../src/creative/looks.js";

const DETAILS = `<div>Name of Institution</div><div>
   DELHI PUBLIC SCHOOL</div><div>Affiliation Number</div><div> 330530 </div><div>State</div><div>BIHAR</div><div>District</div><div>GAYA</div>
<div>Postal Address</div><div>DUBHAL ,P.O -CHAND CHAURA</div><div>Pin Code</div><div>823001</div><div>Website</div><div>www.dpsgaya.com</div>
<div>Year of Foundation</div><div>2013</div><div>Name of Principal/ Head of Institution</div><div>DR K SAHNI</div><div>Status of The School</div><div>Senior Secondary Level</div>`;

const LIST = `<table id="myTable"><tbody><tr>
<td>1</td><td><b>Aff. No. :</b>330530<br /><b>Sch. Code:</b>65000</td><td><b>State : </b>BIHAR<br /><b>District : </b>GAYA</td><td>Senior Secondary Level</td>
<td><b>Name : </b> DELHI PUBLIC SCHOOL <br /> <b>Head/Principal Name: </b>DR K SAHNI</td><td><b>Address : </b>DUBHAL<br /><b>Website : </b>www.dpsgaya.com</td><td><a href="/x">View</a></td></tr>
<tr><td>2</td><td><b>Aff. No. :</b>111111<br /></td><td><b>State : </b>DELHI<br /><b>District : </b>SOUTH</td><td>x</td><td><b>Name : </b> OTHER SCHOOL <br /></td><td><b>Website : </b></td></tr></tbody></table>`;

describe("competitor lookup parsing", () => {
  it("reads a CBSE SARAS details page", () => {
    const s = parseSarasDetails(DETAILS, "330530")!;
    expect(s).toMatchObject({ name: "DELHI PUBLIC SCHOOL", affiliation: "330530", district: "GAYA", pinCode: "823001", website: "www.dpsgaya.com", founded: "2013", principal: "DR K SAHNI" });
  });
  it("reads the SARAS search table", () => {
    const l = parseSarasList(LIST);
    expect(l).toHaveLength(2);
    expect(l[0]).toMatchObject({ affiliation: "330530", name: "DELHI PUBLIC SCHOOL", district: "GAYA", website: "www.dpsgaya.com" });
    expect(l[1].website).toBeUndefined();
  });
  it("finds Instagram and Facebook links on a website and skips share links", () => {
    const r = socialLinks(`<a href="https://www.instagram.com/dpsgaya_bihar/?hl=en">ig</a><a href="https://instagram.com/p/abc">post</a>
      <a href="https://www.facebook.com/delhiPublicSchoolGaya">fb</a><a href="https://www.facebook.com/sharer/sharer.php?u=x">share</a>`);
    expect(r.instagram).toEqual(["dpsgaya_bihar"]);
    expect(r.facebook).toEqual(["https://www.facebook.com/delhiPublicSchoolGaya"]);
  });
  it("prefers the account that matches the school and city", () => {
    const school = { name: "Delhi Public School, Gaya", city: "Gaya", website: "https://www.dpsgaya.com" };
    const right = matchScore(school, { username: "dpsgaya_bihar", name: "DPS Gaya", biography: "Delhi Public School Gaya" });
    const wrong = matchScore(school, { username: "dpsdeoghar_official", name: "DPS Deoghar", biography: "Delhi Public School Deoghar" });
    expect(right).toBeGreaterThan(wrong);
    expect(right).toBeGreaterThanOrEqual(0.8);
  });
  it("gets a page reference from Facebook addresses", () => {
    expect(facebookPageRef("https://www.facebook.com/davpscrrcmugaya")).toBe("davpscrrcmugaya");
    expect(facebookPageRef("https://www.facebook.com/profile.php?id=1234")).toBe("1234");
    expect(facebookPageRef("https://www.facebook.com/sharer/sharer.php")).toBeNull();
    expect(facebookPageRef("https://example.com/x")).toBeNull();
  });
});

describe("competitor design analysis", () => {
  it("measures dominant colours, brightness and saturation", async () => {
    const img = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#d32f2f" } })
      .composite([{ input: await sharp({ create: { width: 100, height: 30, channels: 3, background: "#ffffff" } }).png().toBuffer(), top: 70, left: 0 }]).png().toBuffer();
    const r = await analysePixels(img);
    expect(r.width).toBe(100);
    expect(r.palette[0].share).toBeGreaterThan(0.6);
    expect(r.palette.map((p) => p.hex)).toContain("#ffffff");
    expect(r.visual.saturation).toBeGreaterThan(0.4);
  });
  it("uses the benchmark's preferred layouts most of the time, still avoiding repeats", () => {
    const picks = Array.from({ length: 30 }, (_, i) => pickLook(i * 977, ["centered"], ["centered", "card"]).layout);
    expect(picks.filter((l) => l === "card").length).toBeGreaterThanOrEqual(15);
    expect(picks).not.toContain("centered");
  });
  it("turns the benchmark into prompt rules", () => {
    const t = briefForPrompt({ summary: "", whatWorks: [], gaps: [], recommendations: ["Use real campus photos"], preferredLayouts: [], headlineMaxWords: 6, textDensity: "low", colourAdvice: "Bright.", reelTargetSeconds: 20, reelHookAdvice: "Move fast.", generatedAt: "", basedOnPosts: 30, stats: {} });
    expect(t).toMatch(/Use real campus photos/);
    expect(t).toMatch(/at most 6 words/);
    expect(t).toMatch(/about 20 seconds/);
  });
});
