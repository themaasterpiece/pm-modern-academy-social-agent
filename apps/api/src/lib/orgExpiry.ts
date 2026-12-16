import { DateTime } from "luxon";
import { prismaBase } from "./db.js";
import { DEFAULT_ORG_ID, withOrg } from "./tenant.js";
import { logger } from "./logger.js";
import { notify } from "../notify/index.js";
import { env } from "../config/env.js";

/**
 * Organization expiry. The platform owner gives each organization an end date (expiresAt). After it the
 * organization's pages are read-only (no saving, approving or publishing) and nothing is posted, until the
 * owner renews it. Reminders go to the organization and to the platform owner 30 and 15 days before, and on
 * the day it expires.
 */

const ZONE = "Asia/Kolkata";

/** "2027-03-31" → the last moment of that day in India. */
export function expiryFromDate(date: string): Date {
  const d = DateTime.fromISO(date, { zone: ZONE });
  if (!d.isValid) throw new Error("Invalid date");
  return d.endOf("day").toJSDate();
}

/** The expiry as a calendar date in India ("2027-03-31"), for forms. */
export function expiryDate(expiresAt: Date | null | undefined): string | null {
  return expiresAt ? DateTime.fromJSDate(expiresAt, { zone: ZONE }).toISODate() : null;
}

export const isExpired = (o: { expiresAt?: Date | null }, now = new Date()) => !!o.expiresAt && o.expiresAt.getTime() <= now.getTime();

/** Prisma filter for organizations that may post and run automation: active and not expired. */
export const liveOrgWhere = (now = new Date()) => ({ status: "active", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });

/** Whole days left until the expiry (0 on the last day, negative after). */
export function daysLeft(expiresAt: Date, now = new Date()): number {
  const end = DateTime.fromJSDate(expiresAt, { zone: ZONE }).startOf("day");
  const today = DateTime.fromJSDate(now, { zone: ZONE }).startOf("day");
  return Math.round(end.diff(today, "days").days);
}

const fmt = (d: Date) => DateTime.fromJSDate(d, { zone: ZONE }).toFormat("d LLL yyyy");

type Stage = "30" | "15" | "end";

/** Daily: send the reminders that are due. Each is sent once per expiry date; renewing (a new date) starts again. */
export async function expiryReminders(now = new Date()): Promise<{ sent: string[] }> {
  const orgs = await prismaBase.organization.findMany({ where: { status: "active", expiresAt: { not: null } } });
  const sent: string[] = [];
  for (const o of orgs) {
    const left = daysLeft(o.expiresAt!, now);
    let stage: Stage | null = null;
    if (isExpired(o, now)) stage = o.expiryNoticeEndAt ? null : "end";
    else if (left <= 15) stage = o.expiryNotice15At ? null : "15";
    else if (left <= 30) stage = o.expiryNotice30At ? null : "30";
    if (!stage) continue;
    try {
      await sendExpiryNotice(o, stage, left);
      await prismaBase.organization.update({
        where: { id: o.id },
        data: stage === "end" ? { expiryNoticeEndAt: now } : stage === "15" ? { expiryNotice15At: now, expiryNotice30At: o.expiryNotice30At ?? now } : { expiryNotice30At: now },
      });
      sent.push(`${o.slug}:${stage}`);
    } catch (err) {
      logger.error({ org: o.slug, err: (err as Error).message }, "expiry reminder failed");
    }
  }
  return { sent };
}

async function sendExpiryNotice(o: { id: string; slug: string; name: string; expiresAt: Date | null }, stage: Stage, left: number) {
  const date = fmt(o.expiresAt!);
  const when = left <= 0 ? "today" : left === 1 ? "tomorrow" : `in ${left} days`;
  const key = `org-expiry:${o.id}:${o.expiresAt!.toISOString().slice(0, 10)}:${stage}`;
  const orgTitle = stage === "end" ? "Your account has expired" : `Your account expires ${when} (${date})`;
  const orgBody = stage === "end"
    ? `The social media agent for ${o.name} expired on ${date}. Your pages are now read-only and nothing will be posted. Contact the platform administrator to renew.`
    : `The social media agent for ${o.name} is paid up to ${date}. After that your pages become read-only and nothing will be posted. Contact the platform administrator to renew.`;
  // The organization's own admins: in-app notification plus their own alert channels (phone app, WhatsApp, email).
  await withOrg(o.id, () => notify({ event: "system", severity: stage === "30" ? "warning" : "critical", title: orgTitle, body: orgBody, data: { url: "/notifications" }, dedupeKey: key }));
  // The platform owner, through the main organization's alerts (skip when it is the main organization itself).
  if (o.id !== DEFAULT_ORG_ID) {
    const title = stage === "end" ? `${o.name} has expired` : `${o.name} expires ${when} (${date})`;
    const body = stage === "end"
      ? `${o.name} (/${o.slug}/) expired on ${date}. Its pages are read-only and it is not posting. Open Organizations to renew it.`
      : `${o.name} (/${o.slug}/) is paid up to ${date}. Open Organizations to renew it, or it becomes read-only after that date.`;
    await withOrg(DEFAULT_ORG_ID, () => notify({ event: "system", severity: stage === "30" ? "warning" : "critical", title, body, data: { url: `${env.APP_BASE_URL.replace(/\/$/, "")}/admin/` }, dedupeKey: key }));
  }
}
