import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { PrismaClient } from "./prisma/client.js";

const prisma = new PrismaClient();

after(async () => {
    await prisma.$disconnect();
});

test("database enforces one active poll and snapshot-bound responses", async () => {
    const guildId = `poll-schema-test-${randomUUID()}`;

    try {
        await prisma.guild.create({ data: { id: guildId } });

        const pollSnapshot = {
            guildId,
            activeGuildId: guildId,
            closesAt: new Date("2026-07-20T18:00:00Z"),
            candidateDates: ["2026-07-20"],
            pollChannelId: "poll-channel",
            resultChannelId: "result-channel",
            eventVoiceChannelId: "voice-channel",
            timezone: "America/Sao_Paulo",
            pollSendDay: 1,
            pollCloseDay: 1,
            pollCloseHour: 15,
            pollCloseMinute: 0,
            eventHour: 18,
            eventMinute: 0,
            eventDurationMinutes: 240,
        };

        const results = await Promise.allSettled([
            prisma.poll.create({ data: { ...pollSnapshot, cycleKey: "cycle-a" } }),
            prisma.poll.create({ data: { ...pollSnapshot, cycleKey: "cycle-b" } }),
        ]);

        assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
        assert.equal(results.filter(result => result.status === "rejected").length, 1);

        const successfulResult = results.find(result => result.status === "fulfilled");
        assert.ok(successfulResult?.status === "fulfilled");

        await prisma.pollParticipant.create({
            data: { pollId: successfulResult.value.id, userId: "participant" },
        });
        await prisma.pollResponse.create({
            data: {
                pollId: successfulResult.value.id,
                userId: "participant",
                selectedDates: ["2026-07-20"],
            },
        });

        await assert.rejects(() =>
            prisma.pollResponse.create({
                data: {
                    pollId: successfulResult.value.id,
                    userId: "outsider",
                    selectedDates: ["2026-07-20"],
                },
            }),
        );

        const closing = await prisma.poll.update({
            where: { id: successfulResult.value.id },
            data: {
                status: "CLOSING",
                closedAt: new Date("2026-07-20T18:00:00Z"),
                closingLeaseUntil: new Date("2026-07-20T18:01:00Z"),
            },
        });
        assert.equal(closing.activeGuildId, guildId);
        assert.ok(closing.closingLeaseUntil);
        await assert.rejects(() =>
            prisma.poll.create({ data: { ...pollSnapshot, cycleKey: "cycle-c" } })
        );

        const awaitingDecision = await prisma.poll.update({
            where: { id: successfulResult.value.id },
            data: {
                status: "AWAITING_ADMIN_DECISION",
                decisionReason: "ADMIN_NO_CONSENSUS",
                decisionCandidateDates: ["2026-07-20"],
                decisionMaxCount: 1,
                closingLeaseUntil: null,
            },
        });
        assert.equal(awaitingDecision.activeGuildId, guildId);
        assert.equal(awaitingDecision.closingLeaseUntil, null);

        const closed = await prisma.poll.update({
            where: { id: successfulResult.value.id },
            data: {
                status: "CLOSED",
                activeGuildId: null,
                selectedDate: "2026-07-20",
                selectedByUserId: "admin",
                decidedAt: new Date("2026-07-20T18:02:00Z"),
                closingLeaseUntil: null,
            },
        });
        assert.equal(closed.activeGuildId, null);
        assert.equal(closed.closingLeaseUntil, null);

        const nextCycle = await prisma.poll.create({
            data: {
                ...pollSnapshot,
                cycleKey: "cycle-c",
                status: "OPEN",
                scheduledOpenAt: new Date("2026-07-24T21:00:00Z"),
            },
        });
        assert.equal(nextCycle.activeGuildId, guildId);
        assert.equal(nextCycle.scheduledOpenAt?.toISOString(), "2026-07-24T21:00:00.000Z");

        const expiredAt = new Date("2026-07-26T23:00:00Z");
        const expired = await prisma.poll.update({
            where: { id: nextCycle.id },
            data: { status: "EXPIRED", activeGuildId: null, expiredAt },
        });
        assert.equal(expired.activeGuildId, null);
        assert.equal(expired.expiredAt?.toISOString(), expiredAt.toISOString());

        const followingCycle = await prisma.poll.create({
            data: { ...pollSnapshot, cycleKey: "cycle-d", status: "OPEN" },
        });
        assert.equal(followingCycle.activeGuildId, guildId);
    } finally {
        await prisma.guild.deleteMany({ where: { id: guildId } });
    }
});
