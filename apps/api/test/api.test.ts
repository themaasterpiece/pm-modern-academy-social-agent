import { publicUrl, saveMedia } from "../src/lib/storage.js";
import { DateTime } from "luxon";
import { draftsDueForGeneration, notifyDayIfReady, sweepApprovals } from "../src/content/approvalDay.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { prisma } from "../src/lib/db.js";
import { api, createUser, login, startApp, stopApp, type Session } from "./helpers.js";
import { buildApp } from "../src/app.js";
import { generatePost } from "../src/content/generator.js";
import { updateSettings } from "../src/lib/settings.js";
import { checkPost } from "../src/content/safety.js";
import { ai, providerOverrides } from "../src/ai/router.js";
import { encrypt } from "../src/lib/crypto.js";
import type { FastifyInstance } from "fastify";

let app: FastifyInstance;
let owner: Session;

beforeAll(async () => {
  app = await startApp();
  owner = await login();
});
afterAll(stopApp);

describe("authentication and sessions", () => {
  it("rejects wrong passwords without revealing whether the email exists", async () => {
    const a = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "owner@test.local", password: "wrong-password-x" } });
    const b = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "nobody@test.local", password: "wrong-password-x" } });
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json().message).toBe(b.json().message);
  });
  it("sets an httpOnly, SameSite=Strict session cookie", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "owner@test.local", password: "Owner!Pass2026" } });
    const c = res.cookies.find((x) => x.name === "pmma_sid")!;
    expect(c.httpOnly).toBe(true);
    expect(String(c.sameSite).toLowerCase()).toBe("strict");
  });
  it("requires a session for API routes", async () => {
    expect((await app.inject({ method: "GET", url: "/api/dashboard" })).statusCode).toBe(401);
  });
  it("requires the CSRF header on state-changing requests", async () => {
    const res = await api(owner).post("/api/calendar/plan", {}, { csrf: false });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("csrf");
  });
  it("logout invalidates the session server-side", async () => {
    const s = await login();
    expect((await api(s).post("/api/auth/logout")).statusCode).toBe(200);
    expect((await api(s).get("/api/auth/me")).statusCode).toBe(401);
  });
  it("rate-limits repeated login attempts", async () => {
    const fresh = await buildApp();
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await fresh.inject({ method: "POST", url: "/api/auth/login", payload: { email: "x@test.local", password: "nope-nope-nope" } })).statusCode);
    expect(codes).toContain(429);
    await fresh.close();
  });
});

describe("role-based access", () => {
  it("viewers can read but not change anything", async () => {
    const v = await createUser("VIEWER");
    expect((await api(v).get("/api/dashboard")).statusCode).toBe(200);
    expect((await api(v).post("/api/calendar/plan")).statusCode).toBe(403);
    expect((await api(v).post("/api/publishing/stop", {})).statusCode).toBe(403);
    expect((await api(v).get("/api/users")).statusCode).toBe(403);
  });
  it("editors can stop publishing but cannot approve, manage providers or resume", async () => {
    const e = await createUser("EDITOR");
    expect((await api(e).post("/api/providers", { capability: "text", provider: "gemini", label: "x", apiKey: "abcdefghijk" })).statusCode).toBe(403);
    expect((await api(e).post("/api/publishing/stop", { reason: "editor test" })).statusCode).toBe(200);
    expect((await api(e).post("/api/publishing/resume")).statusCode).toBe(403);
    expect((await api(owner).post("/api/publishing/resume")).statusCode).toBe(200);
  });
  it("admins cannot create owners", async () => {
    const a = await createUser("ADMIN");
    const res = await api(a).post("/api/users", { email: "new-owner@test.local", name: "X", role: "OWNER", password: "Strong-Pass-2026!" });
    expect(res.statusCode).toBe(403);
  });
});

describe("settings and secrets", () => {
  it("validates and audits settings changes", async () => {
    expect((await api(owner).put("/api/settings", { operatingMode: "yolo" })).statusCode).toBe(400);
    expect((await api(owner).put("/api/settings", { publishingStopped: true })).statusCode).toBe(400); // STOP has its own audited endpoint
    const ok = await api(owner).put("/api/settings", { operatingMode: "autonomous" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().operatingMode).toBe("autonomous");
    expect(await prisma.auditLog.count({ where: { action: "settings.updated" } })).toBeGreaterThan(0);
    await api(owner).put("/api/settings", { operatingMode: "approval" });
  });
  it("never returns provider API keys, only a masked hint", async () => {
    const res = await api(owner).post("/api/providers", { capability: "text", provider: "gemini", label: "Gemini test", apiKey: "AIzaSyTESTKEY-1234567890-abcdef" });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("AIzaSyTESTKEY-1234567890-abcdef");
    expect(res.json().hasKey).toBe(true);
    const list = await api(owner).get("/api/providers");
    expect(list.body).not.toContain("1234567890-abcdef");
    expect(list.body).not.toContain("encryptedApiKey");
    const row = await prisma.aiProviderConfig.findFirstOrThrow({ where: { label: "Gemini test" } });
    expect(row.encryptedApiKey).toMatch(/^v1:/);
    await prisma.aiProviderConfig.update({ where: { id: row.id }, data: { enabled: false } });
  });
  it("paid providers get a default monthly cost ceiling", async () => {
    const res = await api(owner).post("/api/providers", { capability: "text", provider: "anthropic", label: "Claude test", apiKey: "sk-ant-test-0000000000" });
    expect(res.json().allowPaid).toBe(false);
    expect(res.json().monthlyCostLimitUsd).toBe(10);
    expect(res.json().blockedReason).toMatch(/paid provider not authorised/);
    const test = await api(owner).post(`/api/providers/${res.json().id}/test`);
    expect(test.json().ok).toBe(false); // no paid call without authorisation
    await prisma.aiProviderConfig.update({ where: { id: res.json().id }, data: { enabled: false } });
  });
});

describe("AI provider router", () => {
  it("never uses a paid provider without authorisation and falls back to free ones", async () => {
    let paidCalls = 0;
    providerOverrides.text = {
      fakepaid: { name: "fakepaid", async generate() { paidCalls++; return { text: "paid", model: "p", costUsd: 1 }; } },
      fakefree: { name: "fakefree", async generate() { return { text: "free", model: "f", costUsd: 0 }; } },
    };
    const paid = await prisma.aiProviderConfig.create({ data: { capability: "text", provider: "fakepaid", label: "Paid", priority: 0, isFree: false, allowPaid: false } });
    const free = await prisma.aiProviderConfig.create({ data: { capability: "text", provider: "fakefree", label: "Free", priority: 1, isFree: true, dailyLimit: 2 } });
    const r1 = await ai.text({ purpose: "test", prompt: "x", system: "y" });
    expect(r1.text).toBe("free");
    expect(paidCalls).toBe(0);
    await ai.text({ purpose: "test", prompt: "x", system: "y" });
    // Daily limit (2) reached: no providers left and no template fallback requested → clear error.
    await expect(ai.text({ purpose: "test", prompt: "x", system: "y" })).rejects.toThrow(/daily limit/);
    // With authorisation the paid provider is used, and its cost is recorded.
    await prisma.aiProviderConfig.update({ where: { id: paid.id }, data: { allowPaid: true, monthlyCostLimitUsd: 1.5 } });
    const r2 = await ai.text({ purpose: "test", prompt: "x", system: "y" });
    expect(r2.text).toBe("paid");
    const usage = await prisma.aiUsage.aggregate({ where: { providerId: paid.id }, _sum: { costUsd: true } });
    expect(usage._sum.costUsd).toBe(1);
    await ai.text({ purpose: "test", prompt: "x", system: "y" });
    // Monthly cost ceiling ($1.50) reached after $2 → blocked, admin notified once.
    await expect(ai.text({ purpose: "test", prompt: "x", system: "y" })).rejects.toThrow(/cost limit/);
    expect(paidCalls).toBe(2);
    expect(await prisma.notification.count({ where: { event: "ai_failure" } })).toBeGreaterThan(0);
    await prisma.aiProviderConfig.deleteMany({ where: { id: { in: [paid.id, free.id] } } });
    delete providerOverrides.text;
  });

  it("uses the offline template engine when asked and nothing else is available", async () => {
    const r = await ai.text({ purpose: "test", prompt: "x", system: "y", templateFallback: () => ({ text: "from template" }) } as never);
    expect(r.provider).toBe("template");
  });
});

describe("content generation pipeline (offline providers)", () => {
  async function draft(category: "PARENT_EDUCATION" | "ADMISSIONS", format: "IMAGE" | "CAROUSEL" | "STORY" | "REEL" = "IMAGE") {
    return prisma.contentPost.create({ data: { title: "Draft", category, format, platforms: ["FACEBOOK", "INSTAGRAM"], status: "GENERATING", scheduledAt: new Date(Date.now() + 86400_000) } });
  }

  it("approval mode: generates copy and creative, then waits for approval", async () => {
    await updateSettings({ operatingMode: "approval" });
    const p = await generatePost((await draft("PARENT_EDUCATION")).id);
    expect(p.status).toBe("PENDING_APPROVAL");
    expect(p.captionInstagram?.length).toBeGreaterThan(40);
    expect(p.hashtags.length).toBeGreaterThan(0);
    expect(p.hashtags.length).toBeLessThanOrEqual(8);
    const media = await prisma.postMedia.findMany({ where: { postId: p.id, role: "final" }, include: { media: true } });
    expect(media).toHaveLength(1);
    expect(media[0].media.width).toBe(1080);
    expect(media[0].media.height).toBe(1350);
    expect(await prisma.publishingJob.count({ where: { postId: p.id } })).toBe(0);
  });

  it("autonomous mode: schedules safe posts automatically", async () => {
    await updateSettings({ operatingMode: "autonomous" });
    const p = await generatePost((await draft("PARENT_EDUCATION", "CAROUSEL")).id);
    expect(p.status).toBe("SCHEDULED");
    expect(await prisma.publishingJob.count({ where: { postId: p.id } })).toBe(2);
    const finals = await prisma.postMedia.count({ where: { postId: p.id, role: "final" } });
    expect(finals).toBeGreaterThanOrEqual(3);
    await updateSettings({ operatingMode: "approval" });
  });

  it("story creatives are 1080×1920", async () => {
    const p = await generatePost((await draft("PARENT_EDUCATION", "STORY")).id);
    const m = await prisma.postMedia.findFirstOrThrow({ where: { postId: p.id, role: "final" }, include: { media: true } });
    expect([m.media.width, m.media.height]).toEqual([1080, 1920]);
  });

  it("approve schedules the post; reject records a reason", async () => {
    const p = await generatePost((await draft("PARENT_EDUCATION")).id);
    const r = await api(owner).post(`/api/posts/${p.id}/approve`);
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe("SCHEDULED");
    const q = await generatePost((await draft("PARENT_EDUCATION")).id);
    const rj = await api(owner).post(`/api/posts/${q.id}/reject`, { reason: "Tone not right" });
    expect(rj.json().status).toBe("REJECTED");
  });

  it("regenerate returns the full post so the drawer can keep showing it", async () => {
    const p = await generatePost((await draft("PARENT_EDUCATION")).id);
    const r = await api(owner).post(`/api/posts/${p.id}/regenerate`, {});
    expect(r.statusCode).toBe(200);
    expect(r.json().id).toBe(p.id);
    expect(r.json().status).toBe("GENERATING");
    expect(Array.isArray(r.json().platforms)).toBe(true);
  });

  it("editing creates a version and can be restored", async () => {
    const p = await generatePost((await draft("PARENT_EDUCATION")).id);
    const before = p.captionFacebook;
    await api(owner).patch(`/api/posts/${p.id}`, { captionFacebook: "A short new caption about reading at home every evening." });
    const versions = await prisma.contentVersion.findMany({ where: { postId: p.id }, orderBy: { version: "asc" } });
    expect(versions.length).toBeGreaterThanOrEqual(2);
    const first = versions[0];
    await api(owner).post(`/api/posts/${p.id}/versions/${first.version}/restore`);
    expect((await prisma.contentPost.findUniqueOrThrow({ where: { id: p.id } })).captionFacebook).toBe(before);
  });
});

describe("safety policy", () => {
  it("lets a generic mention of fees through (no amount)", async () => {
    const r = await checkPost({ id: "x", title: "t", category: "PARENT_EDUCATION", format: "IMAGE", platforms: ["FACEBOOK"], overlayHeadline: "Choosing a School Beyond Fees", overlaySubtext: null, cta: null, hashtags: [], admissionCampaignId: null, captionFacebook: "While location and fees matter, ask the right questions about learning.", captionInstagram: "While location and fees matter, ask the right questions about learning." } as never, []);
    expect(r.issues.filter((i) => i.rule === "fees")).toHaveLength(0);
  });

  const base = { id: "x", title: "t", category: "PARENT_EDUCATION", format: "IMAGE", platforms: ["FACEBOOK"], overlayHeadline: null, overlaySubtext: null, cta: null, hashtags: [], admissionCampaignId: null } as never as Parameters<typeof checkPost>[0];
  const check = (text: string, extra: Partial<Parameters<typeof checkPost>[0]> = {}) => checkPost({ ...base, captionFacebook: text, captionInstagram: text, ...extra }, []);

  it.each([
    ["Fees only ₹1200 per month!", "fees"],
    ["Admission fee is Rs 5000 only", "fees"],
    ["Just 1,500 per month for quality education", "fees"],
    ["Get 20% off on admission this week", "discount"],
    ["Guaranteed admission for every child", "guarantee"],
    ["Our school had 3 district toppers in CBSE results", "results_claim"],
    ["Vote for BJP in the coming election", "political"],
    ["Here is what one parent says: “Best school in Gaya by far” - Mrs Sharma", "testimonial"],
    ["Roll number 23 scored well", "student_pii"],
  ])("blocks %s", async (text, rule) => {
    const r = await check(text);
    expect(r.status).toBe("blocked");
    expect(r.issues.map((i) => i.rule)).toContain(rule);
  });

  it("allows ordinary Hinglish (\"aap\" is not a political party)", async () => {
    const r = await check("Aap bhi try kijiye aur comments mein batayein! Reading builds confidence.");
    expect(r.status).not.toBe("blocked");
  });

  it("allows figurative use of \"roll number\" (no actual number)", async () => {
    const r = await check("Is your child just a roll number, or someone their teachers truly know?");
    expect(r.issues.map((i) => i.rule)).not.toContain("student_pii");
  });

  it("every built-in topic passes the safety rules on its own", async () => {
    const { TOPICS } = await import("../src/content/topics.js");
    for (const [category, topics] of Object.entries(TOPICS)) {
      if (category === "ADMISSIONS") continue; // admissions copy is checked against an approved campaign elsewhere
      for (const t of topics) {
        const text = [t.hook, t.body].join("\n\n");
        const r = await check(text, { category, overlayHeadline: t.headline, overlaySubtext: t.subtext } as never);
        expect(r.status, `${category}/${t.key}: ${JSON.stringify(r.issues)}`).not.toBe("blocked");
      }
    }
  });

  it("blocks competitor names", async () => {
    await prisma.competitor.create({ data: { name: "Example Rival Public School" } });
    const r = await check("We are better than Example Rival Public School");
    expect(r.status).toBe("blocked");
  });

  it("blocks admission announcements without an approved campaign", async () => {
    const r = await check("Admissions open for 2027-28! Register now.", { category: "ADMISSIONS" } as never);
    expect(r.status).toBe("blocked");
  });

  it("blocks real photos of identifiable students without consent", async () => {
    const r = await checkPost({ ...base, captionFacebook: "Sports day fun", captionInstagram: "Sports day fun" }, [{ origin: "REAL_SCHOOL_PHOTO", containsIdentifiableStudents: true, consentDocumented: false, approvedForUse: false }]);
    expect(r.status).toBe("blocked");
  });
});

describe("phone approvals", () => {
  it("gives the push key, registers a phone and lists it without exposing the subscription", async () => {
    const k = await api(owner).get("/api/push/key");
    expect(k.json().publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    const sub = { endpoint: "https://push.example.invalid/send/abc", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };
    const r = await api(owner).post("/api/push/subscribe", { subscription: sub, label: "Android Chrome" });
    expect(r.statusCode).toBe(200);
    expect(String(r.headers["set-cookie"])).toMatch(/pmma_sid=/);
    const list = await api(owner).get("/api/notification-channels");
    const push = list.json().channels.find((c: { kind: string }) => c.kind === "push");
    expect(push.target).toContain("Android Chrome");
    expect(push.target).not.toContain("p256dh");
    expect((await api(owner).post("/api/push/unsubscribe", { endpoint: sub.endpoint })).json().removed).toBe(1);
  });

  it("a generated post waiting for approval creates an alert that links to the phone screen", async () => {
    await updateSettings({ operatingMode: "approval" });
    const d = await prisma.contentPost.create({ data: { title: "Draft", category: "PARENT_EDUCATION", format: "IMAGE", platforms: ["FACEBOOK", "INSTAGRAM"], status: "GENERATING", scheduledAt: new Date(Date.now() + 86400_000) } });
    const p = await generatePost(d.id);
    expect(p.status).toBe("PENDING_APPROVAL");
    const n = await prisma.notification.findFirst({ where: { event: "approval_needed", dedupeKey: { startsWith: `ready:${p.id}:` } } });
    expect((n!.data as { url: string }).url).toBe(`/pm-modern-academy/m?post=${p.id}`);
  });

  it("keeps a list of WhatsApp numbers with names, normalised to +91, without duplicates", async () => {
    const a = await api(owner).post("/api/notification-channels", { kind: "whatsapp", target: "91995 59199", label: "Ravi", events: ["approval_needed"] });
    expect(a.statusCode).toBe(200);
    expect(a.json().target).toBe("+919199559199");
    const b = await api(owner).post("/api/notification-channels", { kind: "whatsapp", target: "+91-94302-17310", label: "Principal" });
    expect(b.json().target).toBe("+919430217310");
    expect((await api(owner).post("/api/notification-channels", { kind: "whatsapp", target: "9199559199" })).statusCode).toBe(400);
    const list = (await api(owner).get("/api/notification-channels")).json().channels.filter((c: { kind: string }) => c.kind === "whatsapp");
    expect(list.map((c: { label: string }) => c.label)).toEqual(expect.arrayContaining(["Ravi", "Principal"]));
    for (const c of [a.json(), b.json()]) await api(owner).del(`/api/notification-channels/${c.id}`);
  });
});

describe("facebook whatsapp share card", () => {
  it("serves Open Graph tags with the post picture and a WhatsApp link", async () => {
    const data = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#123456" } }).jpeg().toBuffer();
    const asset = await saveMedia({ data, mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: "Card" });
    const r = await app!.inject({ method: "GET", url: `/media/s/${asset.publicToken}?t=${encodeURIComponent("Science <is> fun")}` });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain(`/media/sc/${asset.publicToken}-wide.jpg`);
    const img = await app!.inject({ method: "GET", url: `/media/sc/${asset.publicToken}-square.jpg` });
    expect(img.statusCode).toBe(200);
    expect((await sharp(img.rawPayload).metadata()).width).toBe(1080);
    expect(r.body).toContain("Science &lt;is&gt; fun");
    expect((await app!.inject({ method: "GET", url: "/media/s/nope" })).statusCode).toBe(404);
  });
});

describe("approval days", () => {
  const mk = (title: string, at: Date, status: "DRAFT" | "PENDING_APPROVAL" = "DRAFT") =>
    prisma.contentPost.create({ data: { title, category: "PARENT_EDUCATION", format: "IMAGE", platforms: ["FACEBOOK"], status, scheduledAt: at } });
  const day = DateTime.now().setZone("Asia/Kolkata").plus({ days: 9 }).startOf("day");

  it("writes all of a day's posts once that day's first post is in the window", async () => {
    const a = await mk("Morning", day.set({ hour: 7, minute: 30 }).toJSDate());
    const b = await mk("Evening", day.set({ hour: 19 }).toJSDate());
    const hours = (a.scheduledAt!.getTime() - Date.now()) / 3600_000;
    const ids = async (h: number) => (await draftsDueForGeneration(h, 500)).map((p) => p.id).filter((id) => [a.id, b.id].includes(id));
    expect(await ids(hours - 1)).toEqual([]);
    expect((await ids(hours + 1)).sort()).toEqual([a.id, b.id].sort());
  });

  it("sends one alert for the day when its posts are ready, then single alerts after", async () => {
    const d2 = day.plus({ days: 1 });
    const a = await mk("Tiffin", d2.set({ hour: 7, minute: 30 }).toJSDate(), "PENDING_APPROVAL");
    const b = await mk("Reel", d2.set({ hour: 13, minute: 30 }).toJSDate(), "PENDING_APPROVAL");
    expect(await notifyDayIfReady(b.id)).toBe(true);
    const n = await prisma.notification.findFirst({ where: { dedupeKey: `day:${d2.toISODate()}` } });
    expect(n!.title).toMatch(/2 ready/);
    expect(n!.body).toContain("7:30 AM");
    expect(await notifyDayIfReady(a.id)).toBe(false);
  });

  it("skips a post not approved by its time and reminds 2 hours before", async () => {
    const late = await mk("Missed", new Date(Date.now() - 60_000), "PENDING_APPROVAL");
    const soon = await mk("Soon", new Date(Date.now() + 90 * 60_000), "PENDING_APPROVAL");
    await sweepApprovals();
    const l = await prisma.contentPost.findUniqueOrThrow({ where: { id: late.id } });
    expect(l.status).toBe("CANCELLED");
    expect(l.rejectionReason).toMatch(/not approved before/);
    expect((await prisma.contentPost.findUniqueOrThrow({ where: { id: soon.id } })).status).toBe("PENDING_APPROVAL");
    expect(await prisma.notification.findFirst({ where: { dedupeKey: `remind:${soon.id}` } })).not.toBeNull();
    await prisma.contentPost.update({ where: { id: soon.id }, data: { status: "CANCELLED" } });
  });
});

describe("admissions", () => {
  it("accepts the academic year written as 2027-2028", async () => {
    const c = await api(owner).post("/api/admissions", { name: "Admissions 2027 -2028", academicYear: "2027-2028", segment: "all", classes: [{ className: "Nursery - UKG", seatsStatus: "open" }] });
    expect(c.statusCode).toBe(200);
    expect(c.json().academicYear).toBe("2027-28");
  });

  it("any change to dates or fees removes approval", async () => {
    const c = await api(owner).post("/api/admissions", { name: "Admissions 2027-28", academicYear: "2027-28", segment: "all", classes: [{ className: "Nursery", seatsStatus: "open" }] });
    expect(c.statusCode).toBe(200);
    const id = c.json().id;
    expect(c.json().approved).toBe(false);
    expect((await api(owner).post(`/api/admissions/${id}/approve`, { approved: true })).json().approved).toBe(true);
    const edited = await api(owner).patch(`/api/admissions/${id}`, { feeInfoApproved: "Contact the school office for the fee structure" });
    expect(edited.json().approved).toBe(false);
    const editor = await createUser("EDITOR");
    expect((await api(editor).post(`/api/admissions/${id}/approve`, { approved: true })).statusCode).toBe(403);
  });

  it("enquiry webhook needs the secret and stores only the last 4 phone digits", async () => {
    const noToken = await app.inject({ method: "POST", url: "/api/public/enquiry", payload: { source: "website", phone: "+91 98765 43210" } });
    expect(noToken.statusCode).toBe(401);
    const { token } = (await api(owner).post("/api/settings/enquiry-webhook-token")).json();
    const ok = await app.inject({ method: "POST", url: "/api/public/enquiry", headers: { "x-webhook-token": token }, payload: { source: "website", phone: "+91 98765 43210", parentName: "Test Parent", classInterest: "Class 1" } });
    expect(ok.statusCode).toBe(200);
    const e = await prisma.enquiry.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    expect(e.phoneMasked).toBe("••••••3210");
    expect(JSON.stringify(e)).not.toContain("98765");
    expect((await api(owner).get("/api/settings")).body).not.toContain(token);
  });
});

describe("media library", () => {
  async function upload(s: Session, fields: Record<string, string>) {
    const img = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#336699" } }).jpeg().toBuffer();
    const boundary = "----pmmatest";
    const parts = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("");
    const body = Buffer.concat([Buffer.from(parts + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), img, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    return app.inject({ method: "POST", url: "/api/media", payload: body, headers: { cookie: s.cookie, "x-csrf-token": s.csrf, "content-type": `multipart/form-data; boundary=${boundary}` } });
  }
  it("photos of identifiable students are not usable until consent is documented", async () => {
    const res = await upload(owner, { origin: "REAL_SCHOOL_PHOTO", containsIdentifiableStudents: "true", consentDocumented: "false" });
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0].approvedForUse).toBe(false);
    const ok = await upload(owner, { origin: "REAL_SCHOOL_PHOTO", containsIdentifiableStudents: "true", consentDocumented: "true", consentReference: "Consent register p.12" });
    expect(ok.json().items[0].approvedForUse).toBe(true);
  });
  it("rejects disallowed file types", async () => {
    const boundary = "----x";
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.html"\r\nContent-Type: text/html\r\n\r\n<script>alert(1)</script>\r\n--${boundary}--\r\n`;
    const res = await app.inject({ method: "POST", url: "/api/media", payload: body, headers: { cookie: owner.cookie, "x-csrf-token": owner.csrf, "content-type": `multipart/form-data; boundary=${boundary}` } });
    expect(res.statusCode).toBe(400);
  });
  it("staff uploaders: phone photo is auto-rotated, location data removed, kept for review, and they can do nothing else", async () => {
    // Re-use the viewer's session (login is rate-limited) and make that account a staff uploader for this test.
    const staff = await createUser("VIEWER");
    await prisma.membership.updateMany({ where: { userId: staff.userId }, data: { role: "UPLOADER" } });
    // A phone-style JPEG: stored landscape 400×300 with EXIF orientation 6 (rotate 90°) and GPS-like EXIF.
    const raw = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#aa6633" } }).withMetadata({ orientation: 6, exif: { IFD0: { Make: "TestPhone", Copyright: "GPS 24.79N 85.00E" } } }).jpeg().toBuffer();
    expect((await sharp(raw).metadata()).orientation).toBe(6);
    const boundary = "----staff";
    const fields = { origin: "AI_GENERATED", tags: "sports,assembly", title: "Sports day", containsIdentifiableStudents: "false", consentDocumented: "false" };
    const parts = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("");
    const body = Buffer.concat([Buffer.from(parts + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="IMG_1.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), raw, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const res = await app.inject({ method: "POST", url: "/api/media", payload: body, headers: { cookie: staff.cookie, "x-csrf-token": staff.csrf, "content-type": `multipart/form-data; boundary=${boundary}` } });
    expect(res.statusCode).toBe(200);
    const m = res.json().items[0];
    expect(m.origin).toBe("REAL_SCHOOL_PHOTO"); // staff can't label uploads as AI/stock
    expect(m.approvedForUse).toBe(false);
    expect(m.tags).toEqual(expect.arrayContaining(["sports", "assembly", "staff-upload", "needs-review"]));
    expect([m.width, m.height]).toEqual([300, 400]); // rotated upright
    const stored = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: m.id } });
    const { readMedia } = await import("../src/lib/storage.js");
    const meta = await sharp(await readMedia(stored)).metadata();
    expect(meta.orientation ?? 1).toBe(1);
    expect(meta.exif).toBeUndefined();
    // Reviewers are told.
    expect(await prisma.notification.count({ where: { title: { contains: "staff photo" } } })).toBeGreaterThan(0);
    // Staff see only their own uploads and nothing else in the dashboard API.
    const own = await api(staff).get("/api/media");
    expect(own.statusCode).toBe(200);
    expect(own.json().items.every((x: { uploadedBy: string }) => x.uploadedBy === staff.userId)).toBe(true);
    for (const url of ["/api/posts", "/api/dashboard", "/api/settings", "/api/providers"]) expect((await api(staff).get(url)).statusCode).toBe(403);
    expect((await api(staff).patch(`/api/media/${m.id}`, { approve: true })).statusCode).toBe(403);
    expect((await api(staff).del(`/api/media/${m.id}`)).statusCode).toBe(403);
    // Review queue and approval by an owner.
    const queue = await api(owner).get("/api/media?review=true");
    expect(queue.json().items.map((x: { id: string }) => x.id)).toContain(m.id);
    const ok = await api(owner).patch(`/api/media/${m.id}`, { approve: true });
    expect(ok.json().approvedForUse).toBe(true);
    expect(ok.json().tags).not.toContain("needs-review");
    // A normal edit of a still-pending photo must not approve it.
    const res2 = await app.inject({ method: "POST", url: "/api/media", payload: body, headers: { cookie: staff.cookie, "x-csrf-token": staff.csrf, "content-type": `multipart/form-data; boundary=${boundary}` } });
    const m2 = res2.json().items[0];
    expect((await api(owner).patch(`/api/media/${m2.id}`, { title: "x" })).json().approvedForUse).toBe(false);
    await prisma.membership.updateMany({ where: { userId: staff.userId }, data: { role: "VIEWER" } });
  });

  it("explains iPhone HEIC photos instead of failing silently", async () => {
    const boundary = "----heic";
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="IMG.HEIC"\r\nContent-Type: image/heic\r\n\r\nxxxx\r\n--${boundary}--\r\n`;
    const res = await app.inject({ method: "POST", url: "/api/media", payload: body, headers: { cookie: owner.cookie, "x-csrf-token": owner.csrf, "content-type": `multipart/form-data; boundary=${boundary}` } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toMatch(/Most Compatible/);
  });

  it("AI images cannot be relabelled as real school photos", async () => {
    const asset = await prisma.mediaAsset.create({ data: { origin: "AI_GENERATED", kind: "image", mimeType: "image/jpeg", storageKey: `t/${Date.now()}.jpg`, publicToken: `tok${Date.now()}`, bytes: 1, sha256: "x" } });
    const res = await api(owner).patch(`/api/media/${asset.id}`, { origin: "REAL_SCHOOL_PHOTO" });
    expect(res.statusCode).toBe(400);
  });
});

describe("health and dashboard", () => {
  it("health endpoint reports db and redis", async () => {
    const r = await app.inject({ method: "GET", url: "/api/health" });
    expect(r.json()).toMatchObject({ ok: true, db: true, redis: true });
  });
  it("dashboard returns alerts and counts", async () => {
    const r = await api(owner).get("/api/dashboard");
    expect(r.statusCode).toBe(200);
    expect(r.json().counts).toBeDefined();
    expect(Array.isArray(r.json().alerts)).toBe(true);
  });
  it("encrypt helper is used for stored tokens", () => {
    expect(encrypt("x")).toMatch(/^v1:/);
  });
});

describe("competitors: edit and delete", () => {
  it("edits every detail, deletes, and brings a deleted school back when added again", async () => {
    const a = api(owner);
    const c = (await a.post("/api/competitors", { name: "Test Rival School", website: "" })).json();
    const p = await a.patch(`/api/competitors/${c.id}`, { name: "Test Rival School", instagramUsername: "rival_school", instagramUrl: "https://www.instagram.com/rival_school/", facebookUrl: "https://www.facebook.com/rivalschool", cbseAffiliation: "330999", strengths: ["Big campus"], distanceKm: 4 });
    expect(p.statusCode).toBe(200);
    expect(p.json()).toMatchObject({ instagramUsername: "rival_school", facebookUrl: "https://www.facebook.com/rivalschool", strengths: ["Big campus"], distanceKm: 4 });
    expect((await a.del(`/api/competitors/${c.id}`)).statusCode).toBe(200);
    expect((await a.get("/api/competitors")).json().some((x: any) => x.id === c.id)).toBe(false);
    const again = (await a.post("/api/competitors", { name: "Test Rival School", website: "https://rival.example" })).json();
    expect(again.id).toBe(c.id);
    expect(again.active).toBe(true);
  });
});
