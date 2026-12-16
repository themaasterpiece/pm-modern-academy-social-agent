-- Organization subscription expiry and its reminders
ALTER TABLE "Organization" ADD COLUMN "expiresAt" TIMESTAMPTZ(3);
ALTER TABLE "Organization" ADD COLUMN "expiryNotice30At" TIMESTAMPTZ(3);
ALTER TABLE "Organization" ADD COLUMN "expiryNotice15At" TIMESTAMPTZ(3);
ALTER TABLE "Organization" ADD COLUMN "expiryNoticeEndAt" TIMESTAMPTZ(3);
