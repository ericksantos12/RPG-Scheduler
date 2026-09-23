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
import {
    closePoll,
    PollClosingError,
    type PersistedPollDecision,
    type PollClosingRecord,
    type PollClosingRepository,
    type PollResultPublisher,
} from "../../functions/poll-closing.js";
import { Prisma } from "../../database/prisma/client.js";
import { createContainer, createRow, createSeparator, createTextDisplay } from "@magicyan/discord";
import {
    ApplicationCommandOptionType,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    type ChatInputCommandInteraction,
    InteractionContextType,
    PermissionFlagsBits,
    StringSelectMenuBuilder,
    type Guild,
    type SendableChannels,
} from "discord.js";

createCommand({
    name: "sondagem",
    description: "Gerencia sondagens de disponibilidade",
    global: true,
    contexts: [InteractionContextType.Guild],
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
    options: [
        {
            name: "abrir",
            description: "Abre uma sondagem de disponibilidade",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "fechar",
            description: "Fecha a sondagem de disponibilidade ativa",
            type: ApplicationCommandOptionType.Subcommand,
        },
    ],
    async run(interaction) {
        if (!interaction.inCachedGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para gerenciar sondagens nesta mesa." });
            return;
        }

        if (interaction.options.getSubcommand() === "fechar") {
            await runClosePoll(interaction);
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

async function runClosePoll(interaction: ChatInputCommandInteraction<"cached">) {
    const now = new Date();
    const repository = new PrismaPollClosingRepository();

    try {
        const current = await repository.findActive(interaction.guildId);
        const expectsConfirmation = current?.status === "OPEN" && now.getTime() < current.closesAt.getTime();
        if (!expectsConfirmation) await interaction.deferReply({ flags: ["Ephemeral"] });

        const result = await closePoll(
            { guildId: interaction.guildId, now },
            createPollClosingDependencies(interaction.guild, repository),
        );
        if (result.outcome === "REQUIRES_CONFIRMATION") {
            await interaction.reply({
                flags: ["Ephemeral", "IsComponentsV2"],
                components: createEarlyCloseComponents(result.poll!),
            });
            return;
        }
        const poll = result.poll;
        const resultLink = poll?.resultMessageId
            ? `\nhttps://discord.com/channels/${poll.guildId}/${poll.resultChannelId}/${poll.resultMessageId}`
            : "";

        const message = result.outcome === "NOT_FOUND"
            ? "Não existe sondagem ativa para fechar."
            : result.outcome === "PUBLISHING"
                    ? "A sondagem ainda está sendo publicada; aguarde antes de fechar."
                    : result.outcome === "PUBLICATION_FAILED"
                        ? "A publicação da sondagem ainda não foi concluída. Use /sondagem abrir para tentar novamente."
                        : result.outcome === "CLOSING"
                            ? "Outro processo está fechando a sondagem. Tente novamente após alguns segundos."
                            : result.outcome === "AWAITING_ADMIN_DECISION"
                                ? `A sondagem foi fechada e aguarda uma decisão administrativa.${resultLink}`
                                : `A sondagem foi encerrada.${resultLink}`;
        if (interaction.deferred) await interaction.editReply(message);
        else await interaction.reply({ flags: ["Ephemeral"], content: message });
    } catch (error) {
        if (error instanceof PollClosingError) {
            await replyToCloseCommand(interaction, "A decisão foi salva, mas o resultado não pôde ser publicado. Tente /sondagem fechar novamente.");
            return;
        }
        console.error("Unexpected poll closing failure", error);
        await replyToCloseCommand(interaction, "Não foi possível fechar a sondagem agora.");
    }
}

async function replyToCloseCommand(interaction: ChatInputCommandInteraction<"cached">, message: string) {
    if (interaction.deferred || interaction.replied) await interaction.editReply(message);
    else await interaction.reply({ flags: ["Ephemeral"], content: message });
}

type PollWithParticipants = Prisma.PollGetPayload<{
    include: { participants: { select: { userId: true } } };
}>;

type PollClosingSnapshot = Prisma.PollGetPayload<{
    include: {
        participants: {
            select: {
                userId: true;
                response: { select: { selectedDates: true } };
            };
        };
    };
}>;

export class PrismaPollClosingRepository implements PollClosingRepository {
    async findActive(guildId: string) {
        const active = await prisma.poll.findUnique({
            where: { activeGuildId: guildId },
            include: closingInclude,
        });
        if (active) return toClosingRecord(active);

        const latestClosed = await prisma.poll.findFirst({
            where: { guildId, status: "CLOSED" },
            orderBy: { closedAt: "desc" },
            include: closingInclude,
        });
        return latestClosed ? toClosingRecord(latestClosed) : null;
    }

    async findById(pollId: string) {
        const poll = await prisma.poll.findUnique({ where: { id: pollId }, include: closingInclude });
        return poll ? toClosingRecord(poll) : null;
    }

    async claimOpen(pollId: string, claimedAt: Date, leaseUntil: Date) {
        const result = await prisma.poll.updateMany({
            where: { id: pollId, status: "OPEN" },
            data: { status: "CLOSING", closedAt: claimedAt, closingLeaseUntil: leaseUntil },
        });
        return result.count === 1;
    }

    async recoverExpiredLease(pollId: string, claimedAt: Date, leaseUntil: Date) {
        const result = await prisma.poll.updateMany({
            where: { id: pollId, status: "CLOSING", closingLeaseUntil: { lte: claimedAt } },
            data: { closingLeaseUntil: leaseUntil },
        });
        return result.count === 1;
    }

    async readSnapshot(pollId: string) {
        const poll = await prisma.poll.findUnique({ where: { id: pollId }, include: closingInclude });
        return poll ? toClosingRecord(poll) : null;
    }

    async persistDecision(pollId: string, decision: PersistedPollDecision) {
        const result = await prisma.poll.updateMany({
            where: { id: pollId, status: "CLOSING" },
            data: {
                ...decision,
                activeGuildId: decision.status === "CLOSED" ? null : undefined,
                closingLeaseUntil: null,
            },
        });
        if (result.count !== 1) throw new Error(`Poll ${pollId} is no longer closing`);

        const poll = await this.findById(pollId);
        if (!poll) throw new Error(`Poll ${pollId} disappeared after decision`);
        return poll;
    }

    async markResultPublished(pollId: string, resultMessageId: string, resultPublishedAt: Date) {
        const poll = await prisma.poll.update({
            where: { id: pollId },
            data: { resultMessageId, resultPublishedAt },
            include: closingInclude,
        });
        return toClosingRecord(poll);
    }

    async selectAdministrativeDecision(
        pollId: string,
        selectedDate: string,
        selectedByUserId: string,
        decidedAt: Date,
    ) {
        return prisma.$transaction(async transaction => {
            const result = await transaction.poll.updateMany({
                where: { id: pollId, status: "AWAITING_ADMIN_DECISION" },
                data: {
                    status: "CLOSED",
                    activeGuildId: null,
                    selectedDate,
                    selectedByUserId,
                    decidedAt,
                },
            });
            return result.count === 1;
        });
    }
}

const closingInclude = {
    participants: {
        select: {
            userId: true,
            response: { select: { selectedDates: true } },
        },
        orderBy: { createdAt: "asc" as const },
    },
} satisfies Prisma.PollInclude;

export class DiscordPollResultPublisher implements PollResultPublisher {
    constructor(private readonly guild: Guild) { }

    async editOriginalPoll(poll: PollClosingRecord) {
        if (!poll.messageId) return;
        const channel = await this.getChannel(poll.pollChannelId);
        const message = await channel.messages.fetch(poll.messageId);
        await message.edit({
            components: [createContainer(
                "#5865f2",
                createTextDisplay("# Sondagem encerrada"),
                createTextDisplay("As respostas foram bloqueadas e o resultado está sendo processado."),
            )],
        });
    }

    async findExistingResult(poll: PollClosingRecord) {
        const channel = await this.getChannel(poll.resultChannelId);
        const messages = await channel.messages.fetch({ limit: 50 });
        return messages.find(message =>
            message.author.id === this.guild.client.user.id
            && resultMarkers(poll).some(marker =>
                containsCustomId(message.components.map(component => component.toJSON()), marker)
            )
        )?.id ?? null;
    }

    async updateResult(poll: PollClosingRecord, messageId: string) {
        const channel = await this.getChannel(poll.resultChannelId);
        const message = await channel.messages.fetch(messageId);
        await message.edit(resultMessagePayload(poll));
    }

    async publishResult(poll: PollClosingRecord) {
        const channel = await this.getChannel(poll.resultChannelId);
        const message = await channel.send(resultMessagePayload(poll));
        return message.id;
    }

    private async getChannel(channelId: string): Promise<SendableChannels> {
        const channel = await this.guild.channels.fetch(channelId);
        if (!channel?.isSendable()) throw new Error(`Poll channel ${channelId} is unavailable`);
        return channel;
    }
}

function resultMessagePayload(poll: PollClosingRecord) {
    const absentUserIds = poll.participantIds.filter(userId =>
        !poll.responses.some(response => response.userId === userId)
    );
    const components = poll.status === "CLOSED"
        ? createClosedResultComponents(poll, absentUserIds)
        : createPendingResultComponents(poll, absentUserIds);
    return {
        flags: ["IsComponentsV2" as const],
        components,
        allowedMentions: { parse: [] as const, users: absentUserIds },
    };
}

function createClosedResultComponents(poll: PollClosingRecord, absentUserIds: string[]) {
    const date = poll.selectedDate!;
    const title = poll.selectedByUserId ? "# Dia definido pelo administrador" : "# Dia definido";
    const absent = absentUserIds.length > 0
        ? absentUserIds.map(userId => `<@${userId}>`).join(" ")
        : "Nenhum participante sem resposta.";
    return [createContainer(
        "#57f287",
        createTextDisplay(title),
        createTextDisplay(`### ${formatPollCandidateDate(date)} às ${formatPollTime(poll)}\n${poll.decisionMaxCount} de ${poll.participantIds.length} participantes disponíveis`),
        createTextDisplay(`### Participantes sem resposta\n${absent}`),
        createTextDisplay("O evento do Discord ainda será criado."),
        createRow(new ButtonBuilder({
            customId: `poll/result/${poll.id}`,
            label: "Resultado definido",
            style: ButtonStyle.Success,
            disabled: true,
        })),
    )];
}

function createPendingResultComponents(poll: PollClosingRecord, absentUserIds: string[]) {
    const reason = poll.decisionReason === "ADMIN_FULL_CONSENSUS_TIE"
        ? "Mais de um dia teve disponibilidade total."
        : "Nenhum dia teve disponibilidade total.";
    const candidates = poll.decisionCandidateDates.map(date =>
        `- ${formatPollCandidateDate(date)}: ${poll.decisionMaxCount} de ${poll.participantIds.length} (${formatPercentage(poll.decisionMaxCount!, poll.participantIds.length)})`
    ).join("\n");
    const absent = absentUserIds.length > 0
        ? absentUserIds.map(userId => `<@${userId}>`).join(" ")
        : "Nenhum participante sem resposta.";

    return [createContainer(
        "#fee75c",
        createTextDisplay("# Escolha administrativa necessária"),
        createTextDisplay(reason),
        createTextDisplay(`### Candidatos\n${candidates}`),
        createTextDisplay(`### Respostas recebidas\n${poll.responses.length} de ${poll.participantIds.length}`),
        createTextDisplay(`### Participantes sem resposta\n${absent}`),
        createRow(new StringSelectMenuBuilder({
            customId: `poll/decision/${poll.id}`,
            placeholder: "Escolha o dia do evento",
            minValues: 1,
            maxValues: 1,
            options: poll.decisionCandidateDates.map(date => ({
                label: formatPollCandidateDate(date),
                value: date,
            })),
        })),
    )];
}

function resultMarkers(poll: PollClosingRecord) {
    return poll.status === "CLOSED"
        ? [`poll/result/${poll.id}`, `poll/decision/${poll.id}`]
        : [`poll/decision/${poll.id}`];
}

function formatPollTime(poll: Pick<PollClosingRecord, "eventHour" | "eventMinute">) {
    return `${poll.eventHour.toString().padStart(2, "0")}:${poll.eventMinute.toString().padStart(2, "0")}`;
}

function formatPercentage(count: number, total: number) {
    const percentage = Math.round((count / total) * 1_000) / 10;
    return `${percentage.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

function toClosingRecord(poll: PollClosingSnapshot): PollClosingRecord {
    return {
        id: poll.id,
        guildId: poll.guildId,
        cycleKey: poll.cycleKey,
        activeGuildId: poll.activeGuildId,
        status: poll.status,
        closesAt: poll.closesAt,
        candidateDates: [...poll.candidateDates],
        pollChannelId: poll.pollChannelId,
        resultChannelId: poll.resultChannelId,
        timezone: poll.timezone,
        eventHour: poll.eventHour,
        eventMinute: poll.eventMinute,
        participantIds: poll.participants.map(participant => participant.userId),
        responses: poll.participants.flatMap(participant => participant.response
            ? [{ userId: participant.userId, selectedDates: [...participant.response.selectedDates] }]
            : []),
        messageId: poll.messageId,
        decisionReason: poll.decisionReason,
        decisionCandidateDates: [...poll.decisionCandidateDates],
        decisionMaxCount: poll.decisionMaxCount,
        selectedDate: poll.selectedDate,
        selectedByUserId: poll.selectedByUserId,
        closedAt: poll.closedAt,
        decidedAt: poll.decidedAt,
        closingLeaseUntil: poll.closingLeaseUntil,
        resultMessageId: poll.resultMessageId,
        resultPublishedAt: poll.resultPublishedAt,
    };
}

export function createPollClosingDependencies(
    guild: Guild,
    repository: PollClosingRepository = new PrismaPollClosingRepository(),
) {
    return {
        repository,
        publisher: new DiscordPollResultPublisher(guild),
        reportError: (message: string, error: unknown) => console.error(message, error),
    };
}

export function createEarlyCloseComponents(poll: PollClosingRecord) {
    const deadline = Math.floor(poll.closesAt.getTime() / 1_000);
    return [createContainer(
        "#fee75c",
        createTextDisplay("# Confirmar fechamento antecipado"),
        createTextDisplay("Participantes ainda podem responder. Confirme somente se deseja encerrar a coleta agora."),
        createTextDisplay(`### Progresso\n${poll.responses.length} de ${poll.participantIds.length} participantes responderam`),
        createTextDisplay(`### Prazo\n<t:${deadline}:F> (<t:${deadline}:R>)`),
        createRow(
            new ButtonBuilder({
                customId: `poll/close-confirm/${poll.id}`,
                label: "Confirmar fechamento",
                style: ButtonStyle.Danger,
            }),
            new ButtonBuilder({
                customId: `poll/close-cancel/${poll.id}`,
                label: "Cancelar",
                style: ButtonStyle.Secondary,
            }),
        ),
    )];
}

export class PrismaPollOpeningRepository implements PollOpeningRepository {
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
                    scheduledOpenAt: snapshot.scheduledOpenAt,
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

    async markExpired(pollId: string, expiredAt: Date) {
        await prisma.poll.updateMany({
            where: {
                id: pollId,
                status: { in: ["PUBLISHING", "PUBLICATION_FAILED"] },
                expiredAt: null,
            },
            data: { status: "EXPIRED", activeGuildId: null, expiredAt },
        });
        const poll = await this.findById(pollId);
        if (!poll) throw new Error(`Poll ${pollId} disappeared while expiring`);
        return poll;
    }
}

export class DiscordPollOpeningGateway implements PollOpeningGateway {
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
        scheduledOpenAt: poll.scheduledOpenAt,
        activeGuildId: poll.activeGuildId,
        expiredAt: poll.expiredAt,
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
