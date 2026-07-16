-- AlterEnum
ALTER TYPE "public"."poll_status" ADD VALUE 'EXPIRED';

-- AlterTable
ALTER TABLE "public"."polls" ADD COLUMN     "blockedCycleKey" TEXT,
ADD COLUMN     "blockedNoticeAt" TIMESTAMP(3),
ADD COLUMN     "blockedNoticeMessageId" TEXT,
ADD COLUMN     "expiredAt" TIMESTAMP(3),
ADD COLUMN     "scheduledOpenAt" TIMESTAMP(3);
