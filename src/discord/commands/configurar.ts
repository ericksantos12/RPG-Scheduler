import { prisma } from "#database";
import { createCommand } from "#base";
import { getGuildConfigurationStatus, type GuildConfiguration } from "../../functions/guild-configuration.js";
import { createContainer, createRow, createSection, createSeparator, createTextDisplay } from "@magicyan/discord";
import {
    ButtonBuilder,
    ButtonStyle,
    PermissionFlagsBits,
    type APIMessageTopLevelComponent,
    type JSONEncodable,
} from "discord.js";

const weekdays = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const pendingLabels: Record<string, string> = {
    pollChannelId: "canal da sondagem",
    resultChannelId: "canal do resultado",
    eventVoiceChannelId: "canal do evento",
    pollSendDay: "dia de abertura",
    pollSendTime: "horário de abertura",
    pollCloseDay: "dia de fechamento",
    pollCloseTime: "horário de fechamento",
    eventTime: "horário do evento",
    eventDurationHours: "duração do evento",
    timezone: "timezone",
    roster: "jogadores",
};

createCommand({
    name: "configurar",
    description: "Configura a mesa de RPG",
    global: true,
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
    async run(interaction) {
        if (!interaction.inGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para configurar esta mesa." });
            return;
        }

        await interaction.reply({
            flags: ["Ephemeral", "IsComponentsV2"],
            components: await createConfigurationPanel(interaction.guildId, 1),
        });
    },
});

export async function createConfigurationPanel(guildId: string, page: number) {
    const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        include: {
            scheduleConfig: true,
            rosterMembers: {
                select: { userId: true },
                orderBy: { createdAt: "asc" },
            },
        },
    });
    const configuration = guild?.scheduleConfig;
    const roster = guild?.rosterMembers ?? [];
    const status = getGuildConfigurationStatus(configuration, roster.length);
    const sections = pageComponents(page, configuration, roster.map((member: { userId: string }) => member.userId));
    const statusText = status.ready
        ? "### Pronta para sondagem\nTodas as opções obrigatórias estão configuradas."
        : `### Configuração incompleta\nPendente: ${status.pending.map(field => pendingLabels[field] ?? field).join(", ")}.`;
    const chunks = page === 2 ? [sections.slice(0, 4), sections.slice(4)] : [sections];
    const containers = chunks.map((chunk, index) => createContainer(
        status.ready ? "#22c55e" : "#fbbd23",
        index === 0 ? [
            createTextDisplay(`# Configuração da mesa\nPágina ${page} de 3`),
            createTextDisplay(statusText),
        ] : [],
        withSeparators(chunk),
        index === chunks.length - 1 ? navigationRow(page) : [],
    ));

    return containers as JSONEncodable<APIMessageTopLevelComponent>[];
}

function pageComponents(page: number, configuration: GuildConfiguration | null | undefined, roster: string[]) {
    switch (page) {
        case 1:
            return [
                configurationSection("Canal da sondagem", channelValue(configuration?.pollChannelId), "pollChannelId", page),
                configurationSection("Canal do resultado", channelValue(configuration?.resultChannelId), "resultChannelId", page),
                configurationSection("Canal do evento", channelValue(configuration?.eventVoiceChannelId), "eventVoiceChannelId", page),
            ];
        case 2:
            return [
                configurationSection("Dia de abertura", weekdayValue(configuration?.pollSendDay), "pollSendDay", page),
                configurationSection("Horário de abertura", timeValue(configuration?.pollSendHour, configuration?.pollSendMinute), "pollSendTime", page),
                configurationSection("Dia de fechamento", weekdayValue(configuration?.pollCloseDay), "pollCloseDay", page),
                configurationSection("Horário de fechamento", timeValue(configuration?.pollCloseHour, configuration?.pollCloseMinute), "pollCloseTime", page),
                configurationSection("Horário do evento", timeValue(configuration?.eventHour, configuration?.eventMinute), "eventTime", page),
                configurationSection("Timezone", configuration?.timezone ?? "America/Sao_Paulo (padrão)", "timezone", page),
                configurationSection("Duração", durationValue(configuration?.eventDurationMinutes), "eventDurationHours", page),
            ];
        case 3:
            return [configurationSection(
                `Jogadores (${roster.length}/25)`,
                roster.length > 0 ? roster.map(userId => `<@${userId}>`).join(" ") : "Nenhum jogador configurado",
                "roster",
                page,
            )];
        default:
            throw new RangeError(`Invalid configuration page: ${page}`);
    }
}

function configurationSection(label: string, value: string, field: string, page: number) {
    return createSection(
        `### ${label}\n${value}`,
        new ButtonBuilder({
            customId: `configuration/edit/${field}/${page}`,
            label: "Alterar",
            style: ButtonStyle.Secondary,
        }),
    );
}

function withSeparators<T>(components: T[]) {
    return components.flatMap((component, index) =>
        index === components.length - 1 ? [component] : [component, createSeparator()]
    );
}

function navigationRow(page: number) {
    return createRow(
        new ButtonBuilder({
            customId: `configuration/page/${page - 1}`,
            label: "Anterior",
            style: ButtonStyle.Secondary,
            disabled: page === 1,
        }),
        new ButtonBuilder({
            customId: `configuration/current/${page}`,
            label: `${page}/3`,
            style: ButtonStyle.Secondary,
            disabled: true,
        }),
        new ButtonBuilder({
            customId: `configuration/page/${page + 1}`,
            label: "Próxima",
            style: ButtonStyle.Secondary,
            disabled: page === 3,
        }),
    );
}

function channelValue(channelId: string | null | undefined) {
    return channelId ? `<#${channelId}>` : "Não configurado";
}

function weekdayValue(day: number | null | undefined) {
    return day === null || day === undefined ? "Não configurado" : weekdays[day] ?? "Valor inválido";
}

function timeValue(hour: number | null | undefined, minute: number | null | undefined) {
    if (hour === null || hour === undefined || minute === null || minute === undefined) return "Não configurado";
    return `${hour.toString().padStart(2, "0")}:${minute.toString().padStart(2, "0")}`;
}

function durationValue(minutes: number | null | undefined) {
    const hours = (minutes ?? 240) / 60;
    return `${hours} ${hours === 1 ? "hora" : "horas"}`;
}
