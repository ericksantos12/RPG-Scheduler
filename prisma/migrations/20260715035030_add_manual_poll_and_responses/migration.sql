/*
  Warnings:

  - The primary key for the `poll_responses` table will be changed. If it partially fails, the table could be left without primary key constraint.
  - You are about to drop the column `id` on the `poll_responses` table. All the data in the column will be lost.
  - You are about to drop the column `selectedDays` on the `poll_responses` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[activeGuildId]` on the table `polls` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[messageId]` on the table `polls` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[guildId,cycleKey]` on the table `polls` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `cycleKey` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `eventDurationMinutes` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `eventHour` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `eventMinute` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `eventVoiceChannelId` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `pollChannelId` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `pollCloseDay` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `pollCloseHour` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `pollCloseMinute` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `pollSendDay` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `resultChannelId` to the `polls` table without a default value. This is not possible if the table is not empty.
  - Added the required column `timezone` to the `polls` table without a default value. This is not possible if the table is not empty.

*/
-- DropForeignKey
ALTER TABLE "public"."poll_responses" DROP CONSTRAINT "poll_responses_pollId_fkey";

-- DropIndex
DROP INDEX "public"."poll_responses_pollId_userId_key";

-- AlterTable
ALTER TABLE "public"."poll_responses" DROP CONSTRAINT "poll_responses_pkey",
DROP COLUMN "id",
DROP COLUMN "selectedDays",
ADD COLUMN     "selectedDates" TEXT[],
ADD CONSTRAINT "poll_responses_pkey" PRIMARY KEY ("pollId", "userId");

-- AlterTable
ALTER TABLE "public"."polls" ADD COLUMN     "activeGuildId" TEXT,
ADD COLUMN     "candidateDates" TEXT[],
ADD COLUMN     "cycleKey" TEXT NOT NULL,
ADD COLUMN     "eventDurationMinutes" INTEGER NOT NULL,
ADD COLUMN     "eventHour" INTEGER NOT NULL,
ADD COLUMN     "eventMinute" INTEGER NOT NULL,
ADD COLUMN     "eventVoiceChannelId" TEXT NOT NULL,
ADD COLUMN     "pollChannelId" TEXT NOT NULL,
ADD COLUMN     "pollCloseDay" INTEGER NOT NULL,
ADD COLUMN     "pollCloseHour" INTEGER NOT NULL,
ADD COLUMN     "pollCloseMinute" INTEGER NOT NULL,
ADD COLUMN     "pollSendDay" INTEGER NOT NULL,
ADD COLUMN     "resultChannelId" TEXT NOT NULL,
ADD COLUMN     "timezone" TEXT NOT NULL,
ALTER COLUMN "status" SET DEFAULT 'PUBLISHING',
ALTER COLUMN "sentAt" DROP NOT NULL,
ALTER COLUMN "sentAt" DROP DEFAULT;

-- CreateTable
CREATE TABLE "public"."poll_participants" (
    "pollId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "poll_participants_pkey" PRIMARY KEY ("pollId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "polls_activeGuildId_key" ON "public"."polls"("activeGuildId");

-- CreateIndex
CREATE UNIQUE INDEX "polls_messageId_key" ON "public"."polls"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "polls_guildId_cycleKey_key" ON "public"."polls"("guildId", "cycleKey");

-- AddForeignKey
ALTER TABLE "public"."polls" ADD CONSTRAINT "polls_activeGuildId_fkey" FOREIGN KEY ("activeGuildId") REFERENCES "public"."guilds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."poll_participants" ADD CONSTRAINT "poll_participants_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "public"."polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."poll_responses" ADD CONSTRAINT "poll_responses_pollId_userId_fkey" FOREIGN KEY ("pollId", "userId") REFERENCES "public"."poll_participants"("pollId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;
