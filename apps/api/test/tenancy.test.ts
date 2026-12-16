import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { prisma, prismaBase } from "../src/lib/db.js";
import { DEFAULT_ORG_ID, withOrg } from "../src/lib/tenant.js";
import { getSettings, updateSettings } from "../src/lib/settings.js";
import { blockReason, platformAllowance } from "../src/ai/router.js";
import { DateTime } from "luxon";
import { daysLeft, expiryReminders } from "../src/lib/orgExpiry.js";
import { api, connectSandbox, createUser, login, startApp, stopApp, type Session } from "./helpers.js";

let app: FastifyInstance;
let superAdmin: Session;
let orgB: { id: string; slug: string };
let ownerB: Session;
let inviteToken: string;

const SLUG = "sunrise-public-school";

beforeAll(async () => {
  app = await startApp();
  superAdmin = await login();
});
afterAll(stopApp);

describe("organizations (super admin)", () => {
  it("only the super admin can manage organizations", async () => {
    const admin = await createUser("ADMIN", "plainadmin@test.local");
    expect((await api(admin).get("/api/admin/orgs")).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/admin/orgs" })).statusCode).toBe(401);
  });

  it("creates an organization with its own starting data and an invite link", async () => {
    const res = await api(superAdmin).post("/api/admin/orgs", { name: "Sunrise Public School", city: "Patna", state: "Bihar", adminEmail: "head@sunrise.test" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.org.slug).toBe(SLUG);
    expect(body.org.aiDailyLimit).toBe(200);
    expect(body.invite.url).toMatch(new RegExp(`/${SLUG}/invite/`));
    inviteToken = body.invite.url.split("/invite/")[1];
    orgB = { id: body.org.id, slug: SLUG };
    const profile = await withOrg(orgB.id, () => prisma.schoolProfile.findFirst());
    expect(profile?.name).toBe("Sunrise Public School");
    expect(await withOrg(orgB.id, () => prisma.postingRule.count())).toBeGreaterThan(0);
    // The default organization's data is untouched.
    expect((await withOrg(DEFAULT_ORG_ID, () => prisma.schoolProfile.findFirst()))?.name).toBe("PM Modern Academy");
  });

  it("refuses reserved and duplicate web addresses", async () => {
    expect((await api(superAdmin).post("/api/admin/orgs", { name: "Admin", slug: "admin" })).statusCode).toBe(400);
    expect((await api(superAdmin).post("/api/admin/orgs", { name: "Sunrise Public School" })).statusCode).toBe(409);
  });

  it("shows public branding per organization and 404s unknown ones", async () => {
    const b = await app.inject({ method: "GET", url: `/api/org/branding?org=${SLUG}` });
    expect(b.statusCode).toBe(200);
    expect(b.json().name).toBe("Sunrise Public School");
    expect((await app.inject({ method: "GET", url: "/api/org/branding", headers: { "x-org": "no-such-school" } })).statusCode).toBe(404);
  });
});

describe("invites", () => {
  it("lets the invited admin sign up and become OWNER (once)", async () => {
    const info = await app.inject({ method: "GET", url: `/api/org/invites/${inviteToken}` });
    expect(info.json()).toMatchObject({ valid: true, email: "head@sunrise.test", role: "OWNER", hasAccount: false });
    const wrong = await app.inject({ method: "POST", url: `/api/org/invites/${inviteToken}/accept`, payload: { name: "Head", email: "other@sunrise.test", password: "Sunrise!Pass2026" } });
    expect(wrong.statusCode).toBe(400);
    const res = await app.inject({ method: "POST", url: `/api/org/invites/${inviteToken}/accept`, payload: { name: "Head Teacher", email: "head@sunrise.test", password: "Sunrise!Pass2026" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.role).toBe("OWNER");
    const again = await app.inject({ method: "POST", url: `/api/org/invites/${inviteToken}/accept`, payload: { name: "Head Teacher", email: "head@sunrise.test", password: "Sunrise!Pass2026" } });
    expect(again.statusCode).toBe(410);
    ownerB = await login("head@sunrise.test", "Sunrise!Pass2026", SLUG);
  });

  it("an organization's user cannot sign in to, or act in, another organization", async () => {
    const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "head@sunrise.test", password: "Sunrise!Pass2026" } });
    expect(r.statusCode).toBe(403);
    // Their session sent without the org header lands in the default organization, where they are not a member.
    const asDefault = await app.inject({ method: "GET", url: "/api/school", headers: { cookie: ownerB.cookie } });
    expect(asDefault.statusCode).toBe(401);
    expect((await api(ownerB).get("/api/admin/orgs")).statusCode).toBe(403);
  });

  it("/me lists only the user's own organizations", async () => {
    const me = (await api(ownerB).get("/api/auth/me")).json();
    expect(me.org.slug).toBe(SLUG);
    expect(me.orgs.map((o: { slug: string }) => o.slug)).toEqual([SLUG]);
    const sa = (await api(superAdmin).get("/api/auth/me")).json();
    expect(sa.orgs.length).toBeGreaterThanOrEqual(2);
  });
});

describe("data isolation", () => {
  it("posts, profiles and settings never leak between organizations", async () => {
    const a = await api(superAdmin).post("/api/posts", { title: "PMMA only post", category: "ACADEMIC", format: "IMAGE", platforms: ["FACEBOOK"], generate: false });
    expect(a.statusCode).toBe(200);
    const b = await api(ownerB).post("/api/posts", { title: "Sunrise only post", category: "ACADEMIC", format: "IMAGE", platforms: ["FACEBOOK"], generate: false });
    expect(b.statusCode).toBe(200);

    const listB = (await api(ownerB).get("/api/posts")).json();
    expect(listB.items.map((p: { title: string }) => p.title)).toEqual(["Sunrise only post"]);
    const listA = (await api(superAdmin).get("/api/posts")).json();
    expect(listA.items.some((p: { title: string }) => p.title === "Sunrise only post")).toBe(false);
    // Reading another organization's post by id is a 404, not a leak.
    expect((await api(ownerB).get(`/api/posts/${a.json().id}`)).statusCode).toBe(404);
    expect((await api(ownerB).patch(`/api/posts/${a.json().id}`, { captionFacebook: "hijack" })).statusCode).toBe(404);

    expect((await api(ownerB).get("/api/school")).json().name).toBe("Sunrise Public School");
    expect((await api(superAdmin).get("/api/school")).json().name).toBe("PM Modern Academy");

    await withOrg(orgB.id, () => updateSettings({ generateAheadHours: 12 }));
    expect((await withOrg(orgB.id, () => getSettings())).generateAheadHours).toBe(12);
    expect((await withOrg(DEFAULT_ORG_ID, () => getSettings())).generateAheadHours).not.toBe(12);
  });

  it("the super admin can open another organization as its owner", async () => {
    const sb = { ...superAdmin, org: SLUG };
    const list = (await api(sb).get("/api/posts")).json();
    expect(list.items.map((p: { title: string }) => p.title)).toEqual(["Sunrise only post"]);
  });

  it("users of one organization are not listed in another", async () => {
    const users = (await api(ownerB).get("/api/users")).json() as { email: string }[];
    expect(users.map((u) => u.email)).toEqual(["head@sunrise.test"]);
  });

  it("Facebook connection is stored per organization and returns to its own page", async () => {
    const start = await api(ownerB).get("/api/meta/oauth/start");
    const url = new URL(start.json().url);
    const cb = new URL(url.searchParams.get("redirect_uri")!);
    const res = await app.inject({ method: "GET", url: `${cb.pathname}?code=sandbox-code-test&state=${url.searchParams.get("state")}` });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(new RegExp(`/${SLUG}/integrations/facebook\\?connected=`));
    const accB = await prismaBase.socialAccount.findMany({ where: { organizationId: orgB.id } });
    expect(accB.length).toBeGreaterThan(0);
    expect((await api(superAdmin).get("/api/meta/status")).json().accounts).toEqual([]);
    expect((await api(ownerB).get("/api/meta/status")).json().accounts.length).toBe(accB.length);
    // The same Page cannot then be connected by a second organization.
    await connectSandbox(superAdmin);
    expect(await prismaBase.socialAccount.count({ where: { organizationId: DEFAULT_ORG_ID } })).toBe(0);
  });
});

describe("AI providers per organization", () => {
  it("shows shared platform keys read-only and keeps an organization's own keys private", async () => {
    const rows = (await api(ownerB).get("/api/providers")).json() as { id: string; platform: boolean; editable: boolean; keyHint: string | null }[];
    const shared = rows.filter((r) => r.platform);
    expect(shared.length).toBeGreaterThan(0);
    expect(shared.every((r) => !r.editable)).toBe(true);
    expect((await api(ownerB).patch(`/api/providers/${shared[0].id}`, { enabled: false })).statusCode).toBe(403);

    const own = await api(ownerB).post("/api/providers", { capability: "image", provider: "pollinations", label: "Sunrise Pollinations" });
    expect(own.statusCode).toBe(200);
    expect(own.json().platform).toBe(false);
    const seenByA = (await api(superAdmin).get("/api/providers")).json() as { id: string }[];
    expect(seenByA.some((r) => r.id === own.json().id)).toBe(false);
    expect((await api(superAdmin).del(`/api/providers/${own.json().id}`)).statusCode).toBe(404);
  });

  it("caps an organization's daily use of shared keys", async () => {
    const shared = await prismaBase.aiProviderConfig.findFirst({ where: { organizationId: null, isFree: true } });
    expect(shared).toBeTruthy();
    await prismaBase.organization.update({ where: { id: orgB.id }, data: { aiDailyLimit: 1 } });
    await withOrg(orgB.id, () => prisma.aiUsage.create({ data: { providerId: shared!.id, capability: shared!.capability, providerName: shared!.provider, purpose: "test", units: 1, success: true } }));
    expect(await withOrg(orgB.id, () => platformAllowance())).toEqual({ used: 1, limit: 1 });
    expect(await withOrg(orgB.id, () => blockReason(shared!))).toMatch(/daily allowance/);
    // The default organization has no cap.
    expect(await withOrg(DEFAULT_ORG_ID, () => blockReason(shared!))).toBeNull();
  });
});

describe("suspension", () => {
  it("a paused organization's users are locked out; the super admin is not", async () => {
    expect((await api(superAdmin).patch(`/api/admin/orgs/${orgB.id}`, { status: "suspended" })).statusCode).toBe(200);
    const r = await api(ownerB).get("/api/posts");
    expect(r.statusCode).toBe(403);
    expect(r.json().code ?? r.json().error).toBeDefined();
    expect((await api({ ...superAdmin, org: SLUG }).get("/api/posts")).statusCode).toBe(200);
    expect((await api(superAdmin).patch(`/api/admin/orgs/${DEFAULT_ORG_ID}`, { status: "suspended" })).statusCode).toBe(400);
    await api(superAdmin).patch(`/api/admin/orgs/${orgB.id}`, { status: "active" });
  });
});

describe("expiry", () => {
  const day = (offset: number) => DateTime.now().setZone("Asia/Kolkata").plus({ days: offset }).toISODate()!;

  it("only the super admin can set an expiry date; the main organization never expires", async () => {
    expect((await api(ownerB).patch(`/api/admin/orgs/${orgB.id}`, { expiresAt: day(40) })).statusCode).toBe(403);
    const r = await api(superAdmin).patch(`/api/admin/orgs/${orgB.id}`, { expiresAt: day(40) });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ expiresAt: day(40), expired: false, daysLeft: 40 });
    expect((await api(superAdmin).patch(`/api/admin/orgs/${DEFAULT_ORG_ID}`, { expiresAt: day(40) })).statusCode).toBe(400);
    expect((await api(superAdmin).patch(`/api/admin/orgs/${orgB.id}`, { expiresAt: "31-03-2027" })).statusCode).toBe(400);
  });

  it("reminds the organization and the platform owner 30 and 15 days before, once each", async () => {
    const pmmaBefore = await withOrg(DEFAULT_ORG_ID, () => prisma.notification.count({ where: { dedupeKey: { startsWith: "org-expiry:" } } }));
    expect((await expiryReminders()).sent).toEqual([]); // 40 days left: nothing yet
    await api(superAdmin).patch(`/api/admin/orgs/${orgB.id}`, { expiresAt: day(30) });
    expect((await expiryReminders()).sent).toEqual([`${SLUG}:30`]);
    expect((await expiryReminders()).sent).toEqual([]); // not twice
    const orgNote = await withOrg(orgB.id, () => prisma.notification.findFirst({ where: { dedupeKey: { startsWith: "org-expiry:" } }, orderBy: { createdAt: "desc" } }));
    expect(orgNote?.title).toMatch(/expires in 30 days/);
    const ownerNote = await withOrg(DEFAULT_ORG_ID, () => prisma.notification.findFirst({ where: { dedupeKey: { startsWith: "org-expiry:" } }, orderBy: { createdAt: "desc" } }));
    expect(ownerNote?.title).toMatch(/Sunrise Public School expires in 30 days/);
    // Not renewed: the 15-day reminder follows.
    const in15 = DateTime.now().plus({ days: 15 }).toJSDate();
    expect((await expiryReminders(in15)).sent).toEqual([`${SLUG}:15`]);
    expect(await withOrg(DEFAULT_ORG_ID, () => prisma.notification.count({ where: { dedupeKey: { startsWith: "org-expiry:" } } }))).toBe(pmmaBefore + 2);
    // Renewing (a new date) starts the reminders again.
    await api(superAdmin).patch(`/api/admin/orgs/${orgB.id}`, { expiresAt: day(400) });
    const o = await prismaBase.organization.findUnique({ where: { id: orgB.id } });
    expect(o?.expiryNotice30At).toBeNull();
    expect(daysLeft(o!.expiresAt!)).toBe(400);
    expect((await expiryReminders()).sent).toEqual([]);
  });

  it("an expired organization is read-only for its team and stops posting; the super admin can still edit", async () => {
    await prismaBase.organization.update({ where: { id: orgB.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const { forgetOrg } = await import("../src/auth/org.js");
    forgetOrg(SLUG);
    expect((await api(ownerB).get("/api/posts")).statusCode).toBe(200);
    const me = (await api(ownerB).get("/api/auth/me")).json();
    expect(me.org).toMatchObject({ expired: true });
    const w = await api(ownerB).put("/api/school", { name: "Changed" });
    expect(w.statusCode).toBe(403);
    expect(w.json().error).toBe("org_expired");
    expect((await api({ ...superAdmin, org: SLUG }).get("/api/school")).statusCode).toBe(200);
    const { liveOrgWhere } = await import("../src/lib/orgExpiry.js");
    const live = await prismaBase.organization.findMany({ where: liveOrgWhere(), select: { id: true } });
    expect(live.map((x) => x.id)).not.toContain(orgB.id);
    expect((await expiryReminders()).sent).toEqual([`${SLUG}:end`]);
    await api(superAdmin).patch(`/api/admin/orgs/${orgB.id}`, { expiresAt: null });
    forgetOrg(SLUG);
  });
});

describe("deleting an organization", () => {
  it("needs the super admin and the typed address; the address then stops working", async () => {
    const r = await api(superAdmin).post("/api/admin/orgs", { name: "Temp School" });
    const id = r.json().org.id;
    expect((await api(ownerB).del(`/api/admin/orgs/${id}`, { confirmSlug: "temp-school" })).statusCode).toBe(403);
    expect((await api(superAdmin).del(`/api/admin/orgs/${id}`, { confirmSlug: "wrong" })).statusCode).toBe(400);
    expect((await api(superAdmin).del(`/api/admin/orgs/${DEFAULT_ORG_ID}`, { confirmSlug: "pm-modern-academy" })).statusCode).toBe(400);
    expect((await api(superAdmin).del(`/api/admin/orgs/${id}`, { confirmSlug: "temp-school" })).statusCode).toBe(200);
    expect((await api(superAdmin).get("/api/admin/orgs")).json().map((o: { id: string }) => o.id)).not.toContain(id);
    expect((await app.inject({ method: "GET", url: "/api/org/branding?org=temp-school" })).statusCode).toBe(404);
  });
});
