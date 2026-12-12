-- AlterEnum
ALTER TYPE "ExternalProvider" ADD VALUE 'KITSU';

-- AlterEnum
ALTER TYPE "SourceProvider" ADD VALUE 'HLS';

-- CreateEnum
CREATE TYPE "AddonHealth" AS ENUM ('UNKNOWN', 'HEALTHY', 'DEGRADED', 'DOWN');

-- AlterTable
ALTER TABLE "MediaSource" ADD COLUMN     "addonProviderId" TEXT,
ADD COLUMN     "allowedHosts" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "audioLanguages" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "characteristics" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "lastSeenAt" TIMESTAMP(3),
ADD COLUMN     "resolution" TEXT,
ADD COLUMN     "scopeKey" TEXT NOT NULL DEFAULT 'MAIN',
ADD COLUMN     "sizeBytes" BIGINT,
ADD COLUMN     "sourceKey" TEXT,
ADD COLUMN     "subtitleLanguages" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "AddonProvider" (
    "id" TEXT NOT NULL,
    "addonId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "version" TEXT NOT NULL,
    "manifestUrl" TEXT NOT NULL,
    "manifest" JSONB NOT NULL,
    "types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "resources" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "idPrefixes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "logoUrl" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "permissions" JSONB NOT NULL DEFAULT '{}',
    "credentials" TEXT,
    "license" TEXT NOT NULL,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "health" "AddonHealth" NOT NULL DEFAULT 'UNKNOWN',
    "lastCheckedAt" TIMESTAMP(3),
    "lastLatencyMs" INTEGER,
    "lastError" TEXT,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "installedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AddonProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AddonMediaLink" (
    "id" TEXT NOT NULL,
    "addonProviderId" TEXT NOT NULL,
    "stremioId" TEXT NOT NULL,
    "stremioType" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "episodeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AddonMediaLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AddonProvider_manifestUrl_key" ON "AddonProvider"("manifestUrl");

-- CreateIndex
CREATE INDEX "AddonProvider_enabled_priority_idx" ON "AddonProvider"("enabled", "priority");

-- CreateIndex
CREATE INDEX "AddonMediaLink_mediaId_idx" ON "AddonMediaLink"("mediaId");

-- CreateIndex
CREATE INDEX "AddonMediaLink_episodeId_idx" ON "AddonMediaLink"("episodeId");

-- CreateIndex
CREATE UNIQUE INDEX "AddonMediaLink_addonProviderId_stremioId_key" ON "AddonMediaLink"("addonProviderId", "stremioId");

-- CreateIndex
CREATE INDEX "MediaSource_addonProviderId_idx" ON "MediaSource"("addonProviderId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaSource_mediaId_scopeKey_sourceKey_key" ON "MediaSource"("mediaId", "scopeKey", "sourceKey");

-- AddForeignKey
ALTER TABLE "MediaSource" ADD CONSTRAINT "MediaSource_addonProviderId_fkey" FOREIGN KEY ("addonProviderId") REFERENCES "AddonProvider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddonProvider" ADD CONSTRAINT "AddonProvider_installedById_fkey" FOREIGN KEY ("installedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddonMediaLink" ADD CONSTRAINT "AddonMediaLink_addonProviderId_fkey" FOREIGN KEY ("addonProviderId") REFERENCES "AddonProvider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddonMediaLink" ADD CONSTRAINT "AddonMediaLink_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddonMediaLink" ADD CONSTRAINT "AddonMediaLink_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "Episode"("id") ON DELETE CASCADE ON UPDATE CASCADE;
