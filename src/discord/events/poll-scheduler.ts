import { createEvent } from "#base";
import { prisma } from "#database";
import { createContainer, createRow, createTextDisplay } from "@magicyan/discord";
import { ButtonBuilder, ButtonStyle, type Guild, type SendableChannels } from "discord.js";
import { closePoll } from "../../functions/poll-closing.js";
import { openPoll, recoverExpiredPollPublication } from "../../functions/poll-opening.js";
import {
    processPollSchedulerTick,
    startPollScheduler,
    type PollSchedulerGuild,
    type PollSchedulerPoll,
    type PollSchedulerRepository,
} from "../../functions/poll-scheduler.js";
import {
    createPollClosingDependencies,
    DiscordPollOpeningGateway,
    PrismaPollOpeningRepository,
} from "../commands/poll.js";

const schedulerPollSelect = {
    id: true,
    guildId: true,
    cycleKey: true,
    status: true,
    activeGuildId: true,
    closesAt: true,
    scheduledOpenAt: true,
    resultChannelId: true,
    resultMessageId: true,
    blockedCycleKey: true,
    blockedNoticeMessageId: true,
    blockedNoticeAt: true,
    updatedAt: true,
} as const;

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
            select: schedulerPollSelect,
        });
    }

    async findExpiredPublications(now: Date) {
        return prisma.poll.findMany({
            where: {
                status: { in: ["PUBLISHING", "PUBLICATION_FAILED"] },
                closesAt: { lte: now },
            },
            select: schedulerPollSelect,
        });
    }

    async findGuildSchedules(): Promise<PollSchedulerGuild[]> {
        const configurations = await prisma.guildScheduleConfig.findMany({
            select: {
                guildId: true,
                timezone: true,
                pollSendDay: true,
                pollSendHour: true,
                pollSendMinute: true,
                pollCloseDay: true,
                pollCloseHour: true,
                pollCloseMinute: true,
            },
        });
        return configurations.map(({ guildId, ...configuration }) => ({ guildId, configuration }));
    }

    async findPollByCycle(guildId: string, cycleKey: string) {
        return prisma.poll.findUnique({
            where: { guildId_cycleKey: { guildId, cycleKey } },
            select: schedulerPollSelect,
        });
    }

    async findActivePoll(guildId: string) {
        return prisma.poll.findUnique({ where: { activeGuildId: guildId }, select: schedulerPollSelect });
    }

    async findPollById(pollId: string) {
        return prisma.poll.findUnique({ where: { id: pollId }, select: schedulerPollSelect });
    }

    async claimBlockedNotice(pollId: string, cycleKey: string, expectedUpdatedAt: Date, claimedAt: Date) {
        const result = await prisma.poll.updateMany({
            where: { id: pollId, status: "AWAITING_ADMIN_DECISION", updatedAt: expectedUpdatedAt },
            data: {
                blockedCycleKey: cycleKey,
                blockedNoticeMessageId: null,
                blockedNoticeAt: null,
                updatedAt: claimedAt,
            },
        });
        return result.count === 1;
    }

    async markBlockedNoticePublished(pollId: string, cycleKey: string, messageId: string, publishedAt: Date) {
        await prisma.poll.updateMany({
            where: {
                id: pollId,
                status: "AWAITING_ADMIN_DECISION",
                blockedCycleKey: cycleKey,
                blockedNoticeMessageId: null,
            },
            data: { blockedNoticeMessageId: messageId, blockedNoticeAt: publishedAt },
        });
    }
}

class DiscordBlockedNoticeGateway {
    constructor(private readonly guild: Guild) { }

    async findExisting(poll: PollSchedulerPoll, marker: string) {
        const channel = await this.getChannel(poll.resultChannelId);
        const messages = await channel.messages.fetch({ limit: 50 });
        return messages.find(message =>
            message.author.id === this.guild.client.user.id
            && containsCustomId(message.components.map(component => component.toJSON()), marker)
        )?.id ?? null;
    }

    async publish(poll: PollSchedulerPoll, cycleKey: string, marker: string) {
        const channel = await this.getChannel(poll.resultChannelId);
        const decisionLink = poll.resultMessageId
            ? `https://discord.com/channels/${poll.guildId}/${poll.resultChannelId}/${poll.resultMessageId}`
            : null;
        const guidance = decisionLink
            ? `Uma pessoa com a permissão Gerenciar Servidor deve concluir a escolha pendente: ${decisionLink}`
            : "Uma pessoa com a permissão Gerenciar Servidor deve concluir a escolha pendente.";
        const message = await channel.send({
            flags: ["IsComponentsV2"],
            components: [createContainer(
                "#fee75c",
                createTextDisplay("# Novo ciclo bloqueado"),
                createTextDisplay(`O ciclo ${cycleKey} não foi aberto porque a sondagem anterior aguarda uma decisão administrativa.`),
                createTextDisplay(guidance),
                createRow(new ButtonBuilder({
                    customId: marker,
                    label: "Aguardando decisão",
                    style: ButtonStyle.Secondary,
                    disabled: true,
                })),
            )],
            allowedMentions: { parse: [] },
        });
        return message.id;
    }

    private async getChannel(channelId: string): Promise<SendableChannels> {
        const channel = await this.guild.channels.fetch(channelId);
        if (!channel?.isSendable()) throw new Error(`Result channel ${channelId} is unavailable`);
        return channel;
    }
}

createEvent({
    name: "pollScheduler",
    event: "clientReady",
    once: true,
    async run(client) {
        const repository = new PrismaPollSchedulerRepository();
        const guildFor = (guildId: string) => client.guilds.cache.get(guildId) ?? client.guilds.fetch(guildId);

        startPollScheduler({
            runTick: () => processPollSchedulerTick({ now: new Date() }, {
                repository,
                processPoll: async (poll, now) => {
                    const guild = await guildFor(poll.guildId);
                    await closePoll({
                        guildId: poll.guildId,
                        pollId: poll.id,
                        now,
                        confirmed: true,
                    }, createPollClosingDependencies(guild));
                },
                recoverExpiredPublication: async (poll, now) => {
                    const guild = await guildFor(poll.guildId);
                    const openingRepository = new PrismaPollOpeningRepository();
                    const openingPoll = await openingRepository.findById(poll.id);
                    if (!openingPoll) return "EXPIRED";
                    const recovered = await recoverExpiredPollPublication(openingPoll, now, {
                        repository: openingRepository,
                        gateway: new DiscordPollOpeningGateway(guild),
                    });
                    return recovered.status === "OPEN" ? "OPEN" : "EXPIRED";
                },
                openPoll: async (guildId, cycle, now) => {
                    const guild = await guildFor(guildId);
                    await openPoll({ guildId, cycle, now }, {
                        repository: new PrismaPollOpeningRepository(),
                        gateway: new DiscordPollOpeningGateway(guild),
                    });
                },
                findBlockedNotice: async (poll, marker) => {
                    const guild = await guildFor(poll.guildId);
                    return new DiscordBlockedNoticeGateway(guild).findExisting(poll, marker);
                },
                publishBlockedNotice: async (poll, cycleKey, marker) => {
                    const guild = await guildFor(poll.guildId);
                    return new DiscordBlockedNoticeGateway(guild).publish(poll, cycleKey, marker);
                },
                reportError: (item, error) => console.error(`Failed to process scheduled guild/poll ${item.id}`, error),
            }),
            reportError: error => console.error("Failed to query scheduled polls", error),
        });
    },
});

function containsCustomId(value: unknown, customId: string): boolean {
    if (Array.isArray(value)) return value.some(item => containsCustomId(item, customId));
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    if (record.custom_id === customId || record.customId === customId) return true;
    return Object.values(record).some(item => containsCustomId(item, customId));
}
