import { prisma } from "#database";
import { createEvent } from "#base";
import { closePoll } from "../../functions/poll-closing.js";
import {
    processPollSchedulerTick,
    startPollScheduler,
    type PollSchedulerRepository,
} from "../../functions/poll-scheduler.js";
import { createPollClosingDependencies } from "../commands/poll.js";

class PrismaPollSchedulerRepository implements PollSchedulerRepository {
    async findPollsToProcess(now: Date) {
        return prisma.poll.findMany({
            where: {
                OR: [
                    { status: "OPEN", closesAt: { lte: now } },
                    { status: "CLOSING", closingLeaseUntil: { lte: now } },
                    {
                        status: { in: ["CLOSED", "AWAITING_ADMIN_DECISION"] },
                        decisionReason: { not: null },
                        resultMessageId: null,
                    },
                ],
            },
            select: { id: true, guildId: true },
        });
    }
}

createEvent({
    name: "pollScheduler",
    event: "clientReady",
    once: true,
    async run(client) {
        const repository = new PrismaPollSchedulerRepository();
        startPollScheduler({
            runTick: () => processPollSchedulerTick({ now: new Date() }, {
                repository,
                processPoll: async (poll, now) => {
                    const guild = client.guilds.cache.get(poll.guildId) ?? await client.guilds.fetch(poll.guildId);
                    await closePoll({
                        guildId: poll.guildId,
                        pollId: poll.id,
                        now,
                        confirmed: true,
                    }, createPollClosingDependencies(guild));
                },
                reportError: (poll, error) => console.error(`Failed to process scheduled poll ${poll.id}`, error),
            }),
            reportError: error => console.error("Failed to query scheduled polls", error),
        });
    },
});
