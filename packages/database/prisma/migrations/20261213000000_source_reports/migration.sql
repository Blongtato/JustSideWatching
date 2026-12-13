-- AlterEnum
ALTER TYPE "ReportTarget" ADD VALUE 'SOURCE';

-- AlterTable
ALTER TABLE "MediaSource" ADD COLUMN     "blockedByAdmin" BOOLEAN NOT NULL DEFAULT false;
