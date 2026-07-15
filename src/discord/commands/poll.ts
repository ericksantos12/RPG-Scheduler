import { prisma } from "#database";
import { createCommand } from "#base";
import {
    openPoll,
    PollOpeningError,
    type PollOpeningConfiguration,
    type PollOpeningDependencies,
    type PollOpeningGateway,
    type PollOpeningRecord,
    type PollOpeningRepository,
    type PollOpeningSetup,
} from "../../functions/poll-opening.js";
import { Prisma } from "../../database/prisma/client.js";
import { createContainer, createRow, createSeparator, createTextDisplay } from "@magicyan/discord";
import {
    ApplicationCommandOptionType,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    InteractionContextType,
    PermissionFlagsBits,
    type Guild,
    type SendableChannels,
} from "discord.js";

createCommand({
    name: "sondagem",
    description: "Gerencia sondagens de disponibilidade",
    global: true,
    contexts: [InteractionContextType.Guild],
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
    options: [{
        name: "abrir",
        description: "Abre uma sondagem de disponibilidade",
        type: ApplicationCommandOptionType.Subcommand,
    }],
    async run(interaction) {
        if (!interaction.inCachedGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para abrir sondagens nesta mesa." });
            return;
        }

        await interaction.deferReply({ flags: ["Ephemeral"] });

        try {
            const poll = await openPoll(
                { guildId: interaction.guildId, now: new Date() },
                {
                    repository: new PrismaPollOpeningRepository(),
                    gateway: new DiscordPollOpeningGateway(interaction.guild),
                },
            );
            const messageLink = poll.messageId
                ? `\nhttps://discord.com/channels/${poll.guildId}/${poll.pollChannelId}/${poll.messageId}`
                : "";
            const deadlineState = poll.status === "PUBLISHING"
                ? "A publicação está em andamento; tente novamente em alguns segundos."
                : poll.status === "CLOSING"
                    ? "O fechamento está em andamento."
                    : poll.status === "AWAITING_ADMIN_DECISION"
                        ? "A sondagem aguarda uma decisão administrativa."
                : poll.status === "CLOSED"
                    ? "Este ciclo já foi encerrado."
                    : Date.now() >= poll.closesAt.getTime()
                ? "O prazo passou e o fechamento está pendente."
                : `Prazo: <t:${Math.floor(poll.closesAt.getTime() / 1000)}:R>.`;

            await interaction.editReply(`Sondagem ativa. ${deadlineState}${messageLink}`);
        } catch (error) {
            if (error instanceof PollOpeningError) {
                const message = error.code === "INCOMPLETE_CONFIGURATION"
                    ? "A configuração está incompleta. Revise as opções em /configurar."
                    : error.code === "INVALID_ROSTER"
                        ? "O roster deve conter somente membros humanos atuais da guilda."
                        : error.code === "INVALID_CHANNELS"
                            ? "Os canais configurados não estão disponíveis para o bot."
                            : "Não foi possível publicar a sondagem. Tente novamente para reconciliar a mensagem.";
                await interaction.editReply(message);
                return;
            }

            console.error("Unexpected poll opening failure", error);
            await interaction.editReply("Não foi possível abrir a sondagem agora.");
        }
    },
});

type PollWithParticipants = Prisma.PollGetPayload<{
    include: { participants: { select: { userId: true } } };
}>;

class PrismaPollOpeningRepository implements PollOpeningRepository {
    async findActive(guildId: string) {
        const poll = await prisma.poll.findUnique({
            where: { activeGuildId: guildId },
            include: { participants: { select: { userId: true } } },
        });
        return poll ? toOpeningRecord(poll) : null;
    }

    async loadSetup(guildId: string): Promise<PollOpeningSetup> {
        const guild = await prisma.guild.findUnique({
            where: { id: guildId },
            include: {
                scheduleConfig: true,
                rosterMembers: { select: { userId: true }, orderBy: { createdAt: "asc" } },
            },
        });
        return {
            configuration: (guild?.scheduleConfig ?? null) as PollOpeningConfiguration | null,
            roster: guild?.rosterMembers.map(member => member.userId) ?? [],
        };
    }

    async createOrFind(snapshot: Parameters<PollOpeningDependencies["repository"]["createOrFind"]>[0]) {
        try {
            const poll = await prisma.poll.create({
                data: {
                    guild: { connect: { id: snapshot.guildId } },
                    activeGuild: { connect: { id: snapshot.guildId } },
                    cycleKey: snapshot.cycleKey,
                    closesAt: snapshot.closesAt,
                    candidateDates: snapshot.candidateDates,
                    pollChannelId: snapshot.pollChannelId,
                    resultChannelId: snapshot.resultChannelId,
                    eventVoiceChannelId: snapshot.eventVoiceChannelId,
                    timezone: snapshot.timezone,
                    pollSendDay: snapshot.pollSendDay,
                    pollCloseDay: snapshot.pollCloseDay,
                    pollCloseHour: snapshot.pollCloseHour,
                    pollCloseMinute: snapshot.pollCloseMinute,
                    eventHour: snapshot.eventHour,
                    eventMinute: snapshot.eventMinute,
                    eventDurationMinutes: snapshot.eventDurationMinutes,
                    participants: { create: snapshot.participantIds.map(userId => ({ userId })) },
                },
                include: { participants: { select: { userId: true } } },
            });
            return { poll: toOpeningRecord(poll), created: true };
        } catch (error) {
            if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
            const poll = await prisma.poll.findUnique({
                where: { activeGuildId: snapshot.guildId },
                include: { participants: { select: { userId: true } } },
            }) ?? await prisma.poll.findUnique({
                where: { guildId_cycleKey: { guildId: snapshot.guildId, cycleKey: snapshot.cycleKey } },
                include: { participants: { select: { userId: true } } },
            });
            if (!poll) throw error;
            return { poll: toOpeningRecord(poll), created: false };
        }
    }

    async findById(pollId: string) {
        const poll = await prisma.poll.findUnique({
            where: { id: pollId },
            include: { participants: { select: { userId: true } } },
        });
        return poll ? toOpeningRecord(poll) : null;
    }

    async markOpen(pollId: string, messageId: string, sentAt: Date) {
        const poll = await prisma.poll.update({
            where: { id: pollId },
            data: { status: "OPEN", messageId, sentAt },
            include: { participants: { select: { userId: true } } },
        });
        return toOpeningRecord(poll);
    }

    async markPublicationFailed(pollId: string) {
        await prisma.poll.update({ where: { id: pollId }, data: { status: "PUBLICATION_FAILED" } });
    }

    async claimPublication(pollId: string, expectedUpdatedAt: Date, claimedAt: Date) {
        const result = await prisma.poll.updateMany({
            where: {
                id: pollId,
                status: { in: ["PUBLISHING", "PUBLICATION_FAILED"] },
                updatedAt: expectedUpdatedAt,
            },
            data: { status: "PUBLISHING", updatedAt: claimedAt },
        });
        return result.count === 1;
    }
}

class DiscordPollOpeningGateway implements PollOpeningGateway {
    constructor(private readonly guild: Guild) { }

    async validate(guildId: string, setup: PollOpeningSetup) {
        const configuration = setup.configuration;
        if (!configuration) throw new PollOpeningError("INCOMPLETE_CONFIGURATION");

        const [pollChannel, resultChannel, eventChannel] = await Promise.all([
            this.guild.channels.fetch(configuration.pollChannelId).catch(() => null),
            this.guild.channels.fetch(configuration.resultChannelId).catch(() => null),
            this.guild.channels.fetch(configuration.eventVoiceChannelId).catch(() => null),
        ]);
        if (this.guild.id !== guildId
            || !pollChannel || !resultChannel || !eventChannel
            || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(pollChannel.type as ChannelType.GuildText)
            || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(resultChannel.type as ChannelType.GuildText)
            || eventChannel.type !== ChannelType.GuildVoice
            || !pollChannel.isSendable()
            || !resultChannel.isSendable()) {
            throw new PollOpeningError("INVALID_CHANNELS");
        }

        const botMember = this.guild.members.me;
        if (!botMember
            || !pollChannel.permissionsFor(botMember)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])
            || !resultChannel.permissionsFor(botMember)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])
            || !eventChannel.permissionsFor(botMember)?.has(PermissionFlagsBits.ViewChannel)) {
            throw new PollOpeningError("INVALID_CHANNELS");
        }

        const members = await Promise.all(setup.roster.map(userId =>
            this.guild.members.fetch(userId).catch(() => null)
        ));
        if (members.some(member => !member || member.user.bot)) throw new PollOpeningError("INVALID_ROSTER");
    }

    async findExistingMessage(poll: PollOpeningRecord) {
        const channel = await this.getPollChannel(poll.pollChannelId);
        const messages = await channel.messages.fetch({ limit: 50 });
        const customId = `poll/respond/${poll.id}`;
        const existing = messages.find(message =>
            message.author.id === this.guild.client.user.id
            && containsCustomId(message.components.map(component => component.toJSON()), customId)
        );
        return existing?.id ?? null;
    }

    async publish(poll: PollOpeningRecord) {
        const channel = await this.getPollChannel(poll.pollChannelId);
        const message = await channel.send({
            flags: ["IsComponentsV2"],
            components: createPollMessageComponents(poll),
            allowedMentions: { parse: [], users: poll.allowedMentionUserIds },
        });
        return message.id;
    }

    private async getPollChannel(channelId: string): Promise<SendableChannels> {
        const channel = await this.guild.channels.fetch(channelId);
        if (!channel?.isSendable()) throw new PollOpeningError("INVALID_CHANNELS");
        return channel;
    }
}

export type PollMessageData = Pick<PollOpeningRecord, "id" | "closesAt" | "candidateDates" | "participantIds">;

export function createPollMessageComponents(poll: PollMessageData, responseCount = 0) {
    const deadline = Math.floor(poll.closesAt.getTime() / 1000);
    const participants = poll.participantIds.map(userId => `<@${userId}>`).join(" ");
    const dates = poll.candidateDates.map(date => `- ${formatPollCandidateDate(date)}`).join("\n");

    return [createContainer(
        "#5865f2",
        createTextDisplay("# Sondagem de disponibilidade"),
        createTextDisplay(`### Participantes\n${participants}`),
        createSeparator(),
        createTextDisplay(`### Datas disponíveis\n${dates}`),
        createTextDisplay(`### Prazo\n<t:${deadline}:F> (<t:${deadline}:R>)`),
        createTextDisplay(`### Progresso\n${responseCount} de ${poll.participantIds.length} participantes responderam`),
        createRow(new ButtonBuilder({
            customId: `poll/respond/${poll.id}`,
            label: "Informar disponibilidade",
            style: ButtonStyle.Primary,
        })),
    )];
}

function toOpeningRecord(poll: PollWithParticipants): PollOpeningRecord {
    const participantIds = poll.participants.map(participant => participant.userId);
    return {
        id: poll.id,
        guildId: poll.guildId,
        status: poll.status,
        cycleKey: poll.cycleKey,
        closesAt: poll.closesAt,
        candidateDates: [...poll.candidateDates],
        pollChannelId: poll.pollChannelId,
        resultChannelId: poll.resultChannelId,
        eventVoiceChannelId: poll.eventVoiceChannelId,
        timezone: poll.timezone,
        pollSendDay: poll.pollSendDay,
        pollCloseDay: poll.pollCloseDay,
        pollCloseHour: poll.pollCloseHour,
        pollCloseMinute: poll.pollCloseMinute,
        eventHour: poll.eventHour,
        eventMinute: poll.eventMinute,
        eventDurationMinutes: poll.eventDurationMinutes,
        participantIds,
        allowedMentionUserIds: [...participantIds],
        messageId: poll.messageId,
        sentAt: poll.sentAt,
        updatedAt: poll.updatedAt,
    };
}

export function formatPollCandidateDate(date: string) {
    const [year, month, day] = date.split("-").map(Number);
    const value = new Date(Date.UTC(year!, month! - 1, day!, 12));
    const weekday = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(value);
    return `${weekday[0]!.toUpperCase()}${weekday.slice(1)} - ${day!.toString().padStart(2, "0")}/${month!.toString().padStart(2, "0")}`;
}

function containsCustomId(value: unknown, customId: string): boolean {
    if (Array.isArray(value)) return value.some(item => containsCustomId(item, customId));
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    if (record.custom_id === customId || record.customId === customId) return true;
    return Object.values(record).some(item => containsCustomId(item, customId));
}
