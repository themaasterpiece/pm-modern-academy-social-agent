import { env } from "../config/env.js";

/**
 * Optional WhatsApp alerts through a WAHA server (https://waha.devlike.pro) that the school already runs.
 * Only its HTTP API is used: POST /api/sendText. Off until WAHA_URL (and WAHA_API_KEY when WAHA has one) is set in .env.
 */
export function wahaConfigured(): boolean {
  return !!env.WAHA_URL;
}

/** "9430217310" / "+91 94302 17310" → "919430217310@c.us" */
export function wahaChatId(phone: string): string {
  let d = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10) d = `91${d}`;
  if (d.length < 11 || d.length > 15) throw new Error("WhatsApp number must have 10 digits or a country code");
  return `${d}@c.us`;
}

export async function sendWaha(phone: string, text: string): Promise<void> {
  const res = await fetch(`${env.WAHA_URL!.replace(/\/$/, "")}/api/sendText`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(env.WAHA_API_KEY ? { "x-api-key": env.WAHA_API_KEY } : {}) },
    body: JSON.stringify({ session: env.WAHA_SESSION, chatId: wahaChatId(phone), text, linkPreview: true }),
    signal: AbortSignal.timeout(45_000), // WAHA (WEBJS engine) can take a while on a busy NAS
  });
  if (!res.ok) throw new Error(`WhatsApp (WAHA) HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
