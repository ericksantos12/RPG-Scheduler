-- CreateEnum
CREATE TYPE "public"."poll_decision_reason" AS ENUM ('UNANIMOUS', 'ADMIN_FULL_CONSENSUS_TIE', 'ADMIN_NO_CONSENSUS');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "public"."poll_status" ADD VALUE 'CLOSING';
ALTER TYPE "public"."poll_status" ADD VALUE 'AWAITING_ADMIN_DECISION';

-- AlterTable
ALTER TABLE "public"."polls" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closingLeaseUntil" TIMESTAMP(3),
ADD COLUMN     "decidedAt" TIMESTAMP(3),
ADD COLUMN     "decisionCandidateDates" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "decisionMaxCount" INTEGER,
ADD COLUMN     "decisionReason" "public"."poll_decision_reason",
ADD COLUMN     "resultMessageId" TEXT,
ADD COLUMN     "resultPublishedAt" TIMESTAMP(3),
ADD COLUMN     "selectedByUserId" TEXT,
ADD COLUMN     "selectedDate" TEXT;
