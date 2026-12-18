import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Multi-tenancy. Every request and every background job runs inside an organization context; the Prisma
 * extension in db.ts reads it and scopes every query on tenant tables to that organization.
 *
 * With no context (legacy single-school code paths, tests, the CLI) the default organization is used,
 * which is exactly how the system behaved before organizations existed.
 */
export const DEFAULT_ORG_ID = "org_default";

interface TenantContext {
  orgId: string;
}

const als = new AsyncLocalStorage<TenantContext>();

export function currentOrgId(): string {
  return als.getStore()?.orgId ?? DEFAULT_ORG_ID;
}

export function hasOrgContext(): boolean {
  return !!als.getStore();
}

/** Run `fn` (and everything it awaits) as organization `orgId`. */
export function withOrg<T>(orgId: string, fn: () => T): T {
  return als.run({ orgId }, () => {
    const r = fn();
    // Prisma queries are lazy: they run when awaited. Start them here so they run inside this organization.
    if (r && typeof (r as { then?: unknown }).then === "function") return (r as unknown as PromiseLike<unknown>).then((x) => x) as T;
    return r;
  });
}

/** For Fastify hooks: switch the rest of this request to `orgId`. */
export function enterOrg(orgId: string) {
  als.enterWith({ orgId });
}

/** Tables that carry organizationId directly. */
export const TENANT_MODELS = new Set([
  "AuditLog", "SchoolProfile", "ApprovedFact", "BrandKit", "BrandAsset", "SocialAccount", "OAuthToken", "OAuthState",
  "ContentCalendar", "CalendarSlot", "PostingRule", "ContentPost", "MediaAsset", "GenerationJob", "PublishingJob",
  "Competitor", "AnalyticsSnapshot", "StrategyInsight", "Hashtag", "Campaign", "AdmissionCampaign", "Enquiry",
  "TrackedLink", "NotificationChannel", "Notification", "AiUsage", "ProJob",
]);

/** Child tables reached through a parent: scoped by a relation filter on that parent. */
export const CHILD_MODELS: Record<string, string> = {
  PostMedia: "post",
  ContentVersion: "post",
  PublishingAttempt: "job",
  CompetitorObservation: "competitor",
  CompetitorPost: "competitor",
  ProTask: "job",
  AdmissionClass: "campaign",
  LinkClick: "link",
};
