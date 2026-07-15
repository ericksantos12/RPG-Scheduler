import { prisma } from "#database";
import { createResponder } from "#base";
import { createConfigurationPanel } from "../../commands/configurar.js";
import {
    getConfigurationTextInputValue,
    parseConfigurationField,
    parseConfigurationPage,
    parseGuildConfigurationPatch,
    type ConfigurationField,
} from "../../../functions/guild-configuration.js";
import { replaceGuildRoster, type RosterRepository } from "../../../functions/roster.js";
import { ResponderType } from "@constatic/base";
import { createLabel, createModal, createTextInput } from "@magicyan/discord";
import {
    ChannelSelectMenuBuilder,
    ChannelType,
    PermissionFlagsBits,
    StringSelectMenuBuilder,
    TextInputStyle,
    UserSelectMenuBuilder,
    type ModalSubmitInteraction,
    type User,
} from "discord.js";

const valueCustomId = "value";
const weekdays = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const fieldTitles: Record<ConfigurationField, string> = {
    pollChannelId: "Canal da sondagem",
    resultChannelId: "Canal do resultado",
    eventVoiceChannelId: "Canal do evento",
    pollSendDay: "Dia de abertura",
    pollSendTime: "Horário de abertura",
    pollCloseDay: "Dia de fechamento",
    pollCloseTime: "Horário de fechamento",
    eventTime: "Horário do evento",
    timezone: "Timezone",
    eventDurationHours: "Duração do evento",
    roster: "Jogadores",
};

export async function createConfigurationEditor(guildId: string, field: ConfigurationField, page: number) {
    const [configuration, roster] = await Promise.all([
        prisma.guildScheduleConfig.findUnique({ where: { guildId } }),
        field === "roster"
            ? prisma.rosterMember.findMany({ where: { guildId }, select: { userId: true } })
            : Promise.resolve([]),
    ]);
    const customId = `configuration/submit/${field}/${page}`;
    const title = fieldTitles[field];

    if (field === "pollChannelId" || field === "resultChannelId" || field === "eventVoiceChannelId") {
        const channelTypes = field === "eventVoiceChannelId"
            ? [ChannelType.GuildVoice]
            : [ChannelType.GuildText, ChannelType.GuildAnnouncement];
        const select = new ChannelSelectMenuBuilder()
            .setCustomId(valueCustomId)
            .setMinValues(1)
            .setMaxValues(1)
            .setChannelTypes(...channelTypes);
        const current = configuration?.[field];
        if (current) select.setDefaultChannels(current);
        return createModal(customId, title, createLabel(title, "Selecione um canal da guilda.", select));
    }

    if (field === "pollSendDay" || field === "pollCloseDay") {
        const current = configuration?.[field];
        const select = new StringSelectMenuBuilder()
            .setCustomId(valueCustomId)
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(weekdays.map((label, value) => ({ label, value: `${value}`, default: current === value })));
        return createModal(customId, title, createLabel(title, "Selecione o dia da semana.", select));
    }

    if (field === "roster") {
        const select = new UserSelectMenuBuilder()
            .setCustomId(valueCustomId)
            .setMinValues(1)
            .setMaxValues(25);
        const userIds = roster.map((member: { userId: string }) => member.userId);
        if (userIds.length > 0) select.setDefaultUsers(...userIds);
        return createModal(customId, title, createLabel(title, "Selecione de 1 a 25 membros humanos.", select));
    }

    const currentValue = getConfigurationTextInputValue(field, configuration);
    const input = createTextInput({
        customId: valueCustomId,
        style: TextInputStyle.Short,
        required: true,
        ...(currentValue ? { value: currentValue } : {}),
        placeholder: field.endsWith("Time") ? "HH:mm" : field === "eventDurationHours" ? "Ex.: 4" : undefined,
        minLength: 1,
        maxLength: field === "timezone" ? 64 : 5,
    });
    return createModal(customId, title, createLabel(title, input));
}

createResponder({
    customId: "configuration/submit/:field/:page",
    types: [ResponderType.Modal, ResponderType.ModalComponent],
    cache: "cached",
    parse: params => ({
        field: parseConfigurationField(params.field),
        page: parseConfigurationPage(params.page),
    }),
    async run(interaction, { field, page }) {
        if (!interaction.inCachedGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para configurar esta mesa." });
            return;
        }

        try {
            if (field === "roster") {
                await saveRoster(interaction);
            } else {
                const value = modalValue(interaction, field);
                const patch = parseGuildConfigurationPatch({ field, value });
                await prisma.$transaction([
                    prisma.guild.upsert({ where: { id: interaction.guildId }, create: { id: interaction.guildId }, update: {} }),
                    prisma.guildScheduleConfig.upsert({
                        where: { guildId: interaction.guildId },
                        create: { guildId: interaction.guildId, ...patch },
                        update: patch,
                    }),
                ]);
            }

            const components = await createConfigurationPanel(interaction.guildId, page);
            if (interaction.isFromMessage()) {
                await interaction.update({ components });
            } else {
                await interaction.reply({ flags: ["Ephemeral", "IsComponentsV2"], components });
            }
        } catch {
            await interaction.reply({
                flags: ["Ephemeral"],
                content: "Não foi possível salvar essa opção. Revise o valor e tente novamente.",
            });
        }
    },
});

function modalValue(interaction: ModalSubmitInteraction<"cached">, field: ConfigurationField) {
    if (field === "pollChannelId" || field === "resultChannelId" || field === "eventVoiceChannelId") {
        if (!interaction.inCachedGuild()) throw new Error("Guild unavailable");
        const channel = interaction.fields.getSelectedChannels(valueCustomId, true).first();
        if (!channel || channel.guildId !== interaction.guildId) throw new Error("Invalid guild channel");
        const validTypes = field === "eventVoiceChannelId"
            ? [ChannelType.GuildVoice]
            : [ChannelType.GuildText, ChannelType.GuildAnnouncement];
        if (!validTypes.includes(channel.type as ChannelType.GuildVoice)) {
            throw new Error("Invalid channel type");
        }
        const botMember = interaction.guild.members.me;
        const permissions = botMember ? channel.permissionsFor(botMember) : null;
        if (!permissions?.has(PermissionFlagsBits.ViewChannel)) throw new Error("Channel is not visible to the bot");
        if (field !== "eventVoiceChannelId" && !permissions.has(PermissionFlagsBits.SendMessages)) {
            throw new Error("Channel is not writable by the bot");
        }
        return channel.id;
    }

    if (field === "pollSendDay" || field === "pollCloseDay") {
        return Number(interaction.fields.getStringSelectValues(valueCustomId)[0]);
    }

    const value = interaction.fields.getTextInputValue(valueCustomId).trim();
    return field === "eventDurationHours" ? Number(value.replace(",", ".")) : value;
}

async function saveRoster(interaction: ModalSubmitInteraction<"cached">) {
    if (!interaction.inCachedGuild()) throw new Error("Guild unavailable");
    const users = interaction.fields.getSelectedUsers(valueCustomId, true);
    const candidates = await Promise.all(users.map(async (user: User) => ({
        userId: user.id,
        isBot: user.bot,
        isGuildMember: await interaction.guild.members.fetch(user.id).then(() => true, () => false),
    })));
    const repository: RosterRepository = {
        async replace(guildId, userIds) {
            await prisma.$transaction([
                prisma.guild.upsert({ where: { id: guildId }, create: { id: guildId }, update: {} }),
                prisma.rosterMember.deleteMany({ where: { guildId } }),
                prisma.rosterMember.createMany({ data: userIds.map(userId => ({ guildId, userId })) }),
            ]);
        },
    };
    await replaceGuildRoster(interaction.guildId, candidates, repository);
}
