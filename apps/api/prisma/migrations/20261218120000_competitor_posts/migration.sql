-- CreateTable
CREATE TABLE "CompetitorPost" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL,
    "permalink" TEXT,
    "postedAt" TIMESTAMPTZ(3),
    "likes" INTEGER,
    "comments" INTEGER,
    "engagementRate" DOUBLE PRECISION,
    "captionExcerpt" TEXT,
    "slides" INTEGER,
    "durationSec" DOUBLE PRECISION,
    "width" INTEGER,
    "height" INTEGER,
    "palette" JSONB,
    "visual" JSONB,
    "attributes" JSONB,
    "analyzedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompetitorPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompetitorPost_competitorId_postedAt_idx" ON "CompetitorPost"("competitorId", "postedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorPost_competitorId_externalId_key" ON "CompetitorPost"("competitorId", "externalId");

-- AddForeignKey
ALTER TABLE "CompetitorPost" ADD CONSTRAINT "CompetitorPost_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "Competitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

