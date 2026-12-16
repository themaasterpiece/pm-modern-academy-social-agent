-- DropIndex
DROP INDEX "AiProviderConfig_capability_provider_label_key";

-- DropIndex
DROP INDEX "CalendarSlot_slotAt_format_key";

-- DropIndex
DROP INDEX "Competitor_name_key";

-- DropIndex
DROP INDEX "ContentCalendar_month_key";

-- DropIndex
DROP INDEX "Hashtag_tag_key";

-- DropIndex
DROP INDEX "Notification_dedupeKey_key";

-- DropIndex
DROP INDEX "StrategyInsight_weekStart_kind_key";

-- AlterTable
ALTER TABLE "AdmissionCampaign" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "AiProviderConfig" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "AiUsage" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "AnalyticsSnapshot" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "ApprovedFact" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "BrandAsset" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "BrandKit" ADD COLUMN     "organizationId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "CalendarSlot" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "Competitor" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "ContentCalendar" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "ContentPost" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "Enquiry" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "GenerationJob" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "Hashtag" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "MediaAsset" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "NotificationChannel" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "OAuthState" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "OAuthToken" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "PostingRule" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "PublishingJob" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "SchoolProfile" ADD COLUMN     "organizationId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "SocialAccount" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "StrategyInsight" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "TrackedLink" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "aiDailyLimit" INTEGER DEFAULT 200,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'VIEWER',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invite" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "email" TEXT,
    "role" "Role" NOT NULL DEFAULT 'OWNER',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

-- CreateIndex
CREATE INDEX "Membership_organizationId_idx" ON "Membership"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_userId_organizationId_key" ON "Membership"("userId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Invite_tokenHash_key" ON "Invite"("tokenHash");

-- CreateIndex
CREATE INDEX "Invite_organizationId_idx" ON "Invite"("organizationId");

-- CreateIndex
CREATE INDEX "AdmissionCampaign_organizationId_idx" ON "AdmissionCampaign"("organizationId");

-- CreateIndex
CREATE INDEX "AiProviderConfig_organizationId_idx" ON "AiProviderConfig"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "AiProviderConfig_organizationId_capability_provider_label_key" ON "AiProviderConfig"("organizationId", "capability", "provider", "label");

-- CreateIndex
CREATE INDEX "AiUsage_organizationId_idx" ON "AiUsage"("organizationId");

-- CreateIndex
CREATE INDEX "AnalyticsSnapshot_organizationId_idx" ON "AnalyticsSnapshot"("organizationId");

-- CreateIndex
CREATE INDEX "ApprovedFact_organizationId_idx" ON "ApprovedFact"("organizationId");

-- CreateIndex
CREATE INDEX "AuditLog_organizationId_idx" ON "AuditLog"("organizationId");

-- CreateIndex
CREATE INDEX "BrandAsset_organizationId_idx" ON "BrandAsset"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "BrandKit_organizationId_key" ON "BrandKit"("organizationId");

-- CreateIndex
CREATE INDEX "CalendarSlot_organizationId_idx" ON "CalendarSlot"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarSlot_organizationId_slotAt_format_key" ON "CalendarSlot"("organizationId", "slotAt", "format");

-- CreateIndex
CREATE INDEX "Campaign_organizationId_idx" ON "Campaign"("organizationId");

-- CreateIndex
CREATE INDEX "Competitor_organizationId_idx" ON "Competitor"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Competitor_organizationId_name_key" ON "Competitor"("organizationId", "name");

-- CreateIndex
CREATE INDEX "ContentCalendar_organizationId_idx" ON "ContentCalendar"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "ContentCalendar_organizationId_month_key" ON "ContentCalendar"("organizationId", "month");

-- CreateIndex
CREATE INDEX "ContentPost_organizationId_idx" ON "ContentPost"("organizationId");

-- CreateIndex
CREATE INDEX "Enquiry_organizationId_idx" ON "Enquiry"("organizationId");

-- CreateIndex
CREATE INDEX "GenerationJob_organizationId_idx" ON "GenerationJob"("organizationId");

-- CreateIndex
CREATE INDEX "Hashtag_organizationId_idx" ON "Hashtag"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Hashtag_organizationId_tag_key" ON "Hashtag"("organizationId", "tag");

-- CreateIndex
CREATE INDEX "MediaAsset_organizationId_idx" ON "MediaAsset"("organizationId");

-- CreateIndex
CREATE INDEX "Notification_organizationId_idx" ON "Notification"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_organizationId_dedupeKey_key" ON "Notification"("organizationId", "dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationChannel_organizationId_idx" ON "NotificationChannel"("organizationId");

-- CreateIndex
CREATE INDEX "OAuthState_organizationId_idx" ON "OAuthState"("organizationId");

-- CreateIndex
CREATE INDEX "OAuthToken_organizationId_idx" ON "OAuthToken"("organizationId");

-- CreateIndex
CREATE INDEX "PostingRule_organizationId_idx" ON "PostingRule"("organizationId");

-- CreateIndex
CREATE INDEX "PublishingJob_organizationId_idx" ON "PublishingJob"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "SchoolProfile_organizationId_key" ON "SchoolProfile"("organizationId");

-- CreateIndex
CREATE INDEX "SocialAccount_organizationId_idx" ON "SocialAccount"("organizationId");

-- CreateIndex
CREATE INDEX "StrategyInsight_organizationId_idx" ON "StrategyInsight"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "StrategyInsight_organizationId_weekStart_kind_key" ON "StrategyInsight"("organizationId", "weekStart", "kind");

-- CreateIndex
CREATE INDEX "TrackedLink_organizationId_idx" ON "TrackedLink"("organizationId");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invite" ADD CONSTRAINT "Invite_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ───── Data: the existing school becomes the first (default) organization ─────
INSERT INTO "Organization" ("id", "slug", "name", "status", "isDefault", "aiDailyLimit", "createdAt", "updatedAt")
VALUES ('org_default', 'pm-modern-academy', COALESCE((SELECT "name" FROM "SchoolProfile" LIMIT 1), 'PM Modern Academy'), 'active', true, NULL, now(), now());

UPDATE "AdmissionCampaign" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "AiUsage" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "AnalyticsSnapshot" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "ApprovedFact" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "AuditLog" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "BrandAsset" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "BrandKit" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "CalendarSlot" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "Campaign" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "Competitor" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "ContentCalendar" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "ContentPost" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "Enquiry" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "GenerationJob" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "Hashtag" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "MediaAsset" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "Notification" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "NotificationChannel" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "OAuthState" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "OAuthToken" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "PostingRule" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "PublishingJob" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "SchoolProfile" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "SocialAccount" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "StrategyInsight" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
UPDATE "TrackedLink" SET "organizationId" = 'org_default' WHERE "organizationId" IS NULL;
-- AiProviderConfig rows stay NULL: the keys entered so far become the platform's shared keys.

INSERT INTO "Membership" ("id", "userId", "organizationId", "role", "active", "createdAt")
SELECT 'mem_' || "id", "id", 'org_default', "role", "active", now() FROM "User";

UPDATE "SystemSetting" SET "key" = 'settings:org_default' WHERE "key" = 'settings';
