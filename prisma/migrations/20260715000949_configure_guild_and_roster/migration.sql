/*
  Warnings:

  - You are about to drop the column `deadlineDay` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `deadlineHour` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `deadlineMinute` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `eventDurationMinutes` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `eventHour` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `eventMinute` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `pollChannelId` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `resultChannelId` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `sendDay` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `sendHour` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `sendMinute` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the column `timezone` on the `guilds` table. All the data in the column will be lost.
  - You are about to drop the `guild_channels` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `members` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "public"."guild_channels" DROP CONSTRAINT "guild_channels_guildId_fkey";

-- DropForeignKey
ALTER TABLE "public"."members" DROP CONSTRAINT "members_guildId_fkey";

-- DropIndex
DROP INDEX "public"."guilds_id_key";

-- AlterTable
ALTER TABLE "public"."guilds" DROP COLUMN "deadlineDay",
DROP COLUMN "deadlineHour",
DROP COLUMN "deadlineMinute",
DROP COLUMN "eventDurationMinutes",
DROP COLUMN "eventHour",
DROP COLUMN "eventMinute",
DROP COLUMN "pollChannelId",
DROP COLUMN "resultChannelId",
DROP COLUMN "sendDay",
DROP COLUMN "sendHour",
DROP COLUMN "sendMinute",
DROP COLUMN "timezone";

-- DropTable
DROP TABLE "public"."guild_channels";

-- DropTable
DROP TABLE "public"."members";

-- CreateTable
CREATE TABLE "public"."guild_schedule_configs" (
    "guildId" TEXT NOT NULL,
    "pollChannelId" TEXT,
    "resultChannelId" TEXT,
    "eventVoiceChannelId" TEXT,
    "pollSendDay" INTEGER,
    "pollSendHour" INTEGER,
    "pollSendMinute" INTEGER,
    "pollCloseDay" INTEGER,
    "pollCloseHour" INTEGER,
    "pollCloseMinute" INTEGER,
    "eventHour" INTEGER,
    "eventMinute" INTEGER,
    "eventDurationMinutes" INTEGER NOT NULL DEFAULT 240,
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guild_schedule_configs_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "public"."roster_members" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roster_members_pkey" PRIMARY KEY ("guildId","userId")
);

-- AddForeignKey
ALTER TABLE "public"."guild_schedule_configs" ADD CONSTRAINT "guild_schedule_configs_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "public"."guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."roster_members" ADD CONSTRAINT "roster_members_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "public"."guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
