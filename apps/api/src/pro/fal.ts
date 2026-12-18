import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import { prismaBase } from "../lib/db.js";
import { decrypt } from "../lib/crypto.js";
import { currentOrgId, DEFAULT_ORG_ID } from "../lib/tenant.js";
import { env } from "../config/env.js";

/**
 * fal.ai queue client. Requests go to queue.fal.run (returns request_id + status/response URLs). Results arrive by
 * webhook (/api/webhooks/fal, signature checked) or, when the dashboard is not reachable from the internet, by polling.
 */

export const FAL_QUEUE = process.env.FAL_QUEUE_URL ?? "https://queue.fal.run";
const JWKS_URL = process.env.FAL_JWKS_URL ?? "https://rest.fal.ai/.well-known/jwks.json";

export interface FalSubmit { request_id: string; status_url: string; response_url: string }
export type FalStatus = { status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED"; error?: string | null };

/** The organization's fal.ai key: its own fal provider row (fal_image, fal_video or fal) that allows paid use. */
export async function falKey(): Promise<{ key: string; providerId: string; monthlyCapUsd: number | null } | null> {
  const rows = await prismaBase.aiProviderConfig.findMany({
    where: { provider: { in: ["fal_video", "fal_image", "fal"] }, enabled: true, encryptedApiKey: { not: null }, OR: [{ organizationId: currentOrgId() }, { organizationId: null }] },
    orderBy: [{ organizationId: "desc" }, { priority: "asc" }],
  });
  // Platform (shared) paid keys are only for the main organization; other organizations bring their own fal.ai key.
  const row = rows.find((r) => (r.isFree || r.allowPaid) && (r.organizationId || currentOrgId() === DEFAULT_ORG_ID));
  if (!row) return null;
  return { key: decrypt(row.encryptedApiKey!), providerId: row.id, monthlyCapUsd: row.monthlyCostLimitUsd };
}

async function falFetch<T>(url: string, key: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { authorization: `Key ${key}`, "content-type": "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(60_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`fal.ai HTTP ${res.status}: ${text.slice(0, 400)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

export function webhookUrl(): string | null {
  const base = env.PUBLIC_BASE_URL;
  return base?.startsWith("https://") ? `${base.replace(/\/+$/, "")}/api/webhooks/fal` : null;
}

export async function falSubmit(key: string, model: string, input: Record<string, unknown>): Promise<FalSubmit> {
  const hook = webhookUrl();
  const url = `${FAL_QUEUE}/${model}${hook ? `?fal_webhook=${encodeURIComponent(hook)}` : ""}`;
  return falFetch<FalSubmit>(url, key, { method: "POST", body: JSON.stringify(input) });
}

export const falStatus = (key: string, statusUrl: string) => falFetch<FalStatus>(statusUrl, key);
export const falResult = (key: string, responseUrl: string) => falFetch<Record<string, unknown>>(responseUrl, key);

/** First media URL in a fal result: video.url, images[0].url, image.url, audio.url… */
export function resultUrl(out: unknown): string | null {
  const o = out as Record<string, any> | null;
  if (!o) return null;
  return o.video?.url ?? o.images?.[0]?.url ?? o.image?.url ?? o.output?.url ?? o.audio?.url ?? (typeof o.url === "string" ? o.url : null) ?? null;
}

// ── Webhook signature (ED25519 over request id, user id, timestamp and the body's SHA-256) ──

let jwks: { keys: { x: string }[]; at: number } | null = null;
async function falKeys(): Promise<{ x: string }[]> {
  if (jwks && Date.now() - jwks.at < 12 * 3600_000) return jwks.keys;
  const r = await fetch(JWKS_URL, { signal: AbortSignal.timeout(10_000) });
  const j = (await r.json()) as { keys?: { x: string }[] };
  jwks = { keys: j.keys ?? [], at: Date.now() };
  return jwks.keys;
}

export async function verifyFalWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer, keysOverride?: { x: string }[]): Promise<boolean> {
  const h = (n: string) => { const v = headers[n.toLowerCase()]; return Array.isArray(v) ? v[0] : v; };
  const requestId = h("x-fal-webhook-request-id"), userId = h("x-fal-webhook-user-id"), ts = h("x-fal-webhook-timestamp"), sig = h("x-fal-webhook-signature");
  if (!requestId || !userId || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const message = Buffer.from([requestId, userId, ts, createHash("sha256").update(rawBody).digest("hex")].join("\n"), "utf8");
  const signature = Buffer.from(sig, "hex");
  for (const k of keysOverride ?? (await falKeys())) {
    try {
      const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" });
      if (edVerify(null, message, key, signature)) return true;
    } catch { /* try the next key */ }
  }
  return false;
}
