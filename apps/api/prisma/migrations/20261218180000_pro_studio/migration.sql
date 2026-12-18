-- AlterTable
ALTER TABLE "ContentPost" ADD COLUMN "altText" TEXT, ADD COLUMN "firstComment" TEXT, ADD COLUMN "proJobId" TEXT;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "plan" TEXT NOT NULL DEFAULT 'basic', ADD COLUMN "proPriceMonthly" DOUBLE PRECISION, ADD COLUMN "proUntil" TIMESTAMPTZ(3);
UPDATE "Organization" SET "plan" = 'pro' WHERE "isDefault" = true;

-- CreateTable
CREATE TABLE "ProJob" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "format" TEXT NOT NULL,
    "idea" TEXT NOT NULL,
    "channels" TEXT[],
    "tone" TEXT,
    "language" TEXT NOT NULL DEFAULT 'en',
    "stage" TEXT NOT NULL DEFAULT 'queued',
    "status" TEXT NOT NULL DEFAULT 'running',
    "error" TEXT,
    "spec" JSONB,
    "voice" JSONB,
    "outputs" JSONB,
    "estimateUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "postId" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ProJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProTask" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sceneIndex" INTEGER NOT NULL,
    "model" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "requestId" TEXT,
    "statusUrl" TEXT,
    "responseUrl" TEXT,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "resultUrl" TEXT,
    "mediaId" TEXT,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "error" TEXT,
    "submittedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiCache" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "AiCache_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "ProJob_organizationId_createdAt_idx" ON "ProJob"("organizationId", "createdAt");
CREATE UNIQUE INDEX "ProTask_requestId_key" ON "ProTask"("requestId");
CREATE INDEX "ProTask_jobId_idx" ON "ProTask"("jobId");
CREATE INDEX "ProTask_state_idx" ON "ProTask"("state");
ALTER TABLE "ProTask" ADD CONSTRAINT "ProTask_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ProJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
