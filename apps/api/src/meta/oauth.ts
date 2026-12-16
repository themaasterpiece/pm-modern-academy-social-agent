import { createHmac } from "node:crypto";
import { env } from "../config/env.js";
import { prisma, prismaBase } from "../lib/db.js";
import { currentOrgId } from "../lib/tenant.js";
import { decrypt, encrypt, randomToken } from "../lib/crypto.js";
import { badRequest } from "../lib/errors.js";
import { audit } from "../lib/audit.js";
import { dialogBase, graph, MetaError } from "./graph.js";
import type { Platform, SocialAccount } from "../generated/prisma/client.js";

export const REQUIRED_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "read_insights",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_insights",
  "business_management",
];
const FB_REQUIRED = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];
const IG_REQUIRED = ["instagram_basic", "instagram_content_publish"];

export function metaConfigured(): boolean {
  return env.META_MODE === "sandbox" || !!(env.META_APP_ID && env.META_APP_SECRET);
}

function appId() {
  return env.META_MODE === "sandbox" ? env.META_APP_ID ?? "sandbox-app" : env.META_APP_ID!;
}
function appSecret() {
  return env.META_MODE === "sandbox" ? env.META_APP_SECRET ?? "sandbox-secret" : env.META_APP_SECRET!;
}

export function redirectUri(): string {
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/api/meta/oauth/callback`;
}

/** appsecret_proof hardens calls made with user/page tokens. */
export function tokenParams(token: string): { access_token: string; appsecret_proof?: string } {
  const secret = appSecret();
  return { access_token: token, appsecret_proof: createHmac("sha256", secret).update(token).digest("hex") };
}

export async function startOAuth(userId: string): Promise<string> {
  if (!metaConfigured()) throw badRequest("Meta app is not configured. Set META_APP_ID and META_APP_SECRET in .env (see docs/META_SETUP.md).");
  const state = randomToken(24);
  await prisma.oAuthState.create({ data: { state, userId, expiresAt: new Date(Date.now() + 10 * 60_000) } });
  await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  const url = new URL(dialogBase());
  url.searchParams.set("client_id", appId());
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("state", state);
  // Facebook Login for Business apps use a configuration (permissions chosen in the Meta dashboard);
  // classic Facebook Login uses the scope list.
  if (env.META_MODE === "live" && env.META_CONFIG_ID) url.searchParams.set("config_id", env.META_CONFIG_ID);
  else url.searchParams.set("scope", REQUIRED_SCOPES.join(","));
  url.searchParams.set("response_type", "code");
  return url.toString();
}

interface DebugToken {
  data: { is_valid: boolean; expires_at?: number; data_access_expires_at?: number; scopes?: string[]; user_id?: string; error?: { message: string } };
}

export async function debugToken(token: string): Promise<DebugToken["data"]> {
  const res = await graph.get<DebugToken>("debug_token", { input_token: token, access_token: `${appId()}|${appSecret()}` });
  return res.data;
}

interface PageRow {
  id: string;
  name: string;
  access_token: string;
  picture?: { data?: { url?: string } };
  followers_count?: number;
  instagram_business_account?: { id: string; username?: string; profile_picture_url?: string; followers_count?: number; name?: string };
}

/** Handle the OAuth redirect: verify state, exchange code, store encrypted long-lived tokens, link the Page and IG account. */
export async function completeOAuth(code: string, state: string): Promise<{ userId: string; accounts: SocialAccount[] }> {
  const st = await prisma.oAuthState.findFirst({ where: { state } });
  if (!st || st.expiresAt < new Date()) throw badRequest("OAuth state is invalid or expired. Please start the connection again.");
  await prisma.oAuthState.deleteMany({ where: { state } });

  const short = await graph.get<{ access_token: string }>("oauth/access_token", { client_id: appId(), client_secret: appSecret(), redirect_uri: redirectUri(), code });
  const long = await graph.get<{ access_token: string; expires_in?: number }>("oauth/access_token", { grant_type: "fb_exchange_token", client_id: appId(), client_secret: appSecret(), fb_exchange_token: short.access_token });
  const info = await debugToken(long.access_token);
  const scopes = info.scopes ?? [];
  const me = await graph.get<{ id: string; name?: string }>("me", { fields: "id,name", ...tokenParams(long.access_token) });

  await prisma.oAuthToken.deleteMany({ where: { kind: "user_long_lived", fbUserId: me.id } });
  await prisma.oAuthToken.create({
    data: {
      kind: "user_long_lived", fbUserId: me.id, scopes, encryptedToken: encrypt(long.access_token),
      expiresAt: info.expires_at ? new Date(info.expires_at * 1000) : long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null,
      dataAccessExpiresAt: info.data_access_expires_at ? new Date(info.data_access_expires_at * 1000) : null,
    },
  });

  const pages = await graph.get<{ data: PageRow[] }>("me/accounts", {
    fields: "id,name,access_token,picture{url},followers_count,instagram_business_account{id,username,name,profile_picture_url,followers_count}",
    ...tokenParams(long.access_token),
  });
  if (!pages.data?.length) throw badRequest("No Facebook Page was shared. Re-connect and select your organisation's Page. If you have no Page yet, follow the setup guide on this screen.");

  // A Page (and its Instagram) can belong to only one organisation on this platform.
  const otherOrg = await prismaBase.socialAccount.findFirst({
    where: { externalId: { in: pages.data.flatMap((p) => [p.id, p.instagram_business_account?.id].filter(Boolean) as string[]) }, NOT: { organizationId: currentOrgId() } },
    select: { name: true },
  });
  if (otherOrg) throw badRequest(`"${otherOrg.name}" is already connected to another organisation on this platform. Untick it in the Facebook dialog and select only your own Page.`);

  const accounts: SocialAccount[] = [];
  // If several pages were granted, the admin selects the active one on the connection screen; all are stored.
  for (const page of pages.data) {
    const missingFb = FB_REQUIRED.filter((s) => !scopes.includes(s));
    const fb = await upsertAccount("FACEBOOK", page.id, {
      name: page.name, pictureUrl: page.picture?.data?.url, followers: page.followers_count ?? null, grantedScopes: scopes, missingScopes: missingFb,
      status: missingFb.length ? "PERMISSION_MISSING" : "CONNECTED",
    });
    await storePageToken(fb.id, page.access_token, scopes, me.id);
    accounts.push(fb);
    const ig = page.instagram_business_account;
    if (ig) {
      const missingIg = IG_REQUIRED.filter((s) => !scopes.includes(s));
      const igAcc = await upsertAccount("INSTAGRAM", ig.id, {
        name: ig.name ?? ig.username ?? "Instagram", username: ig.username, pictureUrl: ig.profile_picture_url, followers: ig.followers_count ?? null,
        linkedPageId: page.id, grantedScopes: scopes, missingScopes: missingIg, status: missingIg.length ? "PERMISSION_MISSING" : "CONNECTED",
      });
      await storePageToken(igAcc.id, page.access_token, scopes, me.id);
      accounts.push(igAcc);
    }
  }
  // Only one active account per platform: keep the first page unless the admin changes it.
  for (const platform of ["FACEBOOK", "INSTAGRAM"] as Platform[]) {
    const ofPlatform = accounts.filter((a) => a.platform === platform);
    const activeExisting = await prisma.socialAccount.findFirst({ where: { platform, active: true, id: { in: ofPlatform.map((a) => a.id) } } });
    if (!activeExisting && ofPlatform[0]) await setActiveAccount(ofPlatform[0].id);
  }
  await audit({ userId: st.userId, action: "meta.connected", details: { pages: pages.data.map((p) => p.name), scopes } });
  return { userId: st.userId, accounts };
}

async function upsertAccount(platform: Platform, externalId: string, data: Partial<SocialAccount>) {
  return prisma.socialAccount.upsert({
    where: { platform_externalId: { platform, externalId } },
    create: { platform, externalId, name: data.name ?? externalId, ...strip(data), lastHealthCheckAt: new Date(), lastHealthMessage: "Connected via OAuth" },
    update: { ...strip(data), lastHealthCheckAt: new Date(), lastHealthMessage: "Re-connected via OAuth" },
  });
}
function strip(d: Partial<SocialAccount>) {
  const { name, username, pictureUrl, followers, linkedPageId, grantedScopes, missingScopes, status } = d;
  return { name, username, pictureUrl, followers, linkedPageId, grantedScopes, missingScopes, status } as Record<string, unknown>;
}

async function storePageToken(socialAccountId: string, token: string, scopes: string[], fbUserId: string) {
  const info = await debugToken(token).catch(() => null);
  await prisma.oAuthToken.deleteMany({ where: { socialAccountId, kind: "page" } });
  await prisma.oAuthToken.create({
    data: {
      socialAccountId, kind: "page", scopes, fbUserId, encryptedToken: encrypt(token),
      expiresAt: info?.expires_at ? new Date(info.expires_at * 1000) : null,
      dataAccessExpiresAt: info?.data_access_expires_at ? new Date(info.data_access_expires_at * 1000) : null,
    },
  });
}

export async function setActiveAccount(id: string) {
  const acc = await prisma.socialAccount.findUniqueOrThrow({ where: { id } });
  await prisma.$transaction([
    prisma.socialAccount.updateMany({ where: { platform: acc.platform }, data: { active: false } }),
    prisma.socialAccount.update({ where: { id }, data: { active: true } }),
  ]);
  if (acc.platform === "FACEBOOK") {
    // Keep the linked IG account in sync with the selected page.
    const ig = await prisma.socialAccount.findFirst({ where: { platform: "INSTAGRAM", linkedPageId: acc.externalId } });
    if (ig) await setActiveAccountOnly(ig.id, "INSTAGRAM");
  }
}
async function setActiveAccountOnly(id: string, platform: Platform) {
  await prisma.$transaction([
    prisma.socialAccount.updateMany({ where: { platform }, data: { active: false } }),
    prisma.socialAccount.update({ where: { id }, data: { active: true } }),
  ]);
}

export async function pageToken(socialAccountId: string): Promise<string> {
  const t = await prisma.oAuthToken.findFirst({ where: { socialAccountId, kind: "page" }, orderBy: { createdAt: "desc" } });
  if (!t) throw new MetaError("No access token stored for this account. Reconnect in Facebook Integration.", 401, 190);
  return decrypt(t.encryptedToken);
}

export async function disconnect(platform?: Platform) {
  const where = platform ? { platform } : {};
  const accounts = await prisma.socialAccount.findMany({ where });
  for (const a of accounts) {
    await prisma.oAuthToken.deleteMany({ where: { socialAccountId: a.id } });
    await prisma.socialAccount.update({ where: { id: a.id }, data: { status: "NOT_CONNECTED", active: false } });
  }
  if (!platform) await prisma.oAuthToken.deleteMany({ where: { kind: "user_long_lived" } });
}

/**
 * Daily token & permission health check. Detects expiry (alerts 7 days ahead), revoked tokens and missing scopes.
 * Refreshes the long-lived user token when it is within 10 days of expiry (page tokens derived from it don't expire).
 */
export async function checkTokenHealth(): Promise<{ account: string; status: string; message: string }[]> {
  const { notify } = await import("../notify/index.js");
  const results: { account: string; status: string; message: string }[] = [];

  const userTok = await prisma.oAuthToken.findFirst({ where: { kind: "user_long_lived" }, orderBy: { createdAt: "desc" } });
  if (userTok?.expiresAt && userTok.expiresAt.getTime() - Date.now() < 10 * 86400_000 && userTok.expiresAt > new Date()) {
    try {
      const refreshed = await graph.get<{ access_token: string; expires_in?: number }>("oauth/access_token", { grant_type: "fb_exchange_token", client_id: appId(), client_secret: appSecret(), fb_exchange_token: decrypt(userTok.encryptedToken) });
      await prisma.oAuthToken.update({ where: { id: userTok.id }, data: { encryptedToken: encrypt(refreshed.access_token), expiresAt: refreshed.expires_in ? new Date(Date.now() + refreshed.expires_in * 1000) : null } });
    } catch {
      /* reported below via page token checks */
    }
  }

  for (const acc of await prisma.socialAccount.findMany({ where: { status: { not: "NOT_CONNECTED" } } })) {
    let status: SocialAccount["status"] = "CONNECTED";
    let message = "Token valid";
    let missing: string[] = [];
    try {
      const token = await pageToken(acc.id);
      const info = await debugToken(token);
      const required = acc.platform === "FACEBOOK" ? FB_REQUIRED : IG_REQUIRED;
      missing = required.filter((s) => !(info.scopes ?? []).includes(s));
      if (!info.is_valid) {
        status = "EXPIRED";
        message = info.error?.message ?? "Token is no longer valid";
      } else if (missing.length) {
        status = "PERMISSION_MISSING";
        message = `Missing permissions: ${missing.join(", ")}`;
      } else if (info.expires_at && info.expires_at * 1000 - Date.now() < 7 * 86400_000) {
        status = "EXPIRING";
        message = `Token expires on ${new Date(info.expires_at * 1000).toISOString().slice(0, 10)}`;
      } else if (info.data_access_expires_at && info.data_access_expires_at * 1000 - Date.now() < 7 * 86400_000) {
        status = "EXPIRING";
        message = "Data access expires within 7 days — reconnect to renew";
      }
    } catch (err) {
      status = err instanceof MetaError && err.tokenProblem ? "EXPIRED" : "ERROR";
      message = (err as Error).message;
    }
    await prisma.socialAccount.update({ where: { id: acc.id }, data: { status, lastHealthCheckAt: new Date(), lastHealthMessage: message, missingScopes: missing } });
    if (status !== "CONNECTED") {
      await notify({
        event: "token_expiry", severity: status === "EXPIRING" ? "warning" : "critical",
        title: `${acc.platform === "FACEBOOK" ? "Facebook" : "Instagram"} connection: ${status.toLowerCase().replace("_", " ")}`,
        body: `${acc.name}: ${message}. Open Facebook/Instagram Integration and click Reconnect.`,
        dedupeKey: `token:${acc.id}:${status}:${new Date().toISOString().slice(0, 10)}`,
      });
    }
    results.push({ account: acc.name, status, message });
  }
  return results;
}
