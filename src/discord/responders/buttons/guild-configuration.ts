import { createResponder } from "#base";
import { createConfigurationPanel } from "../../commands/configurar.js";
import { createConfigurationEditor } from "../modals/guild-configuration.js";
import { parseConfigurationField, parseConfigurationPage } from "../../../functions/guild-configuration.js";
import { ResponderType } from "@constatic/base";
import { PermissionFlagsBits } from "discord.js";

createResponder({
    customId: "configuration/page/:page",
    types: [ResponderType.Button],
    cache: "cached",
    parse: params => ({ page: parseConfigurationPage(params.page) }),
    async run(interaction, { page }) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para configurar esta mesa." });
            return;
        }

        await interaction.update({
            components: await createConfigurationPanel(interaction.guildId, page),
        });
    },
});

createResponder({
    customId: "configuration/edit/:field/:page",
    types: [ResponderType.Button],
    cache: "cached",
    parse: params => ({
        field: parseConfigurationField(params.field),
        page: parseConfigurationPage(params.page),
    }),
    async run(interaction, { field, page }) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para configurar esta mesa." });
            return;
        }

        await interaction.showModal(await createConfigurationEditor(interaction.guildId, field, page));
    },
});
