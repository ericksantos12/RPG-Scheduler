import { createResponder } from "#base";
import { PollClosingError, selectPollDecision } from "../../../functions/poll-closing.js";
import { createPollClosingDependencies } from "../../commands/poll.js";
import { ResponderType } from "@constatic/base";
import { PermissionFlagsBits } from "discord.js";
import { z } from "zod";

const pollIdSchema = z.string().cuid();

createResponder({
    customId: "poll/decision/:pollId",
    types: [ResponderType.StringSelect],
    cache: "cached",
    parse: params => ({ pollId: pollIdSchema.parse(params.pollId) }),
    async run(interaction, { pollId }) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para definir o dia desta sondagem." });
            return;
        }
        if (interaction.values.length !== 1) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Selecione exatamente uma data." });
            return;
        }

        await interaction.deferReply({ flags: ["Ephemeral"] });
        try {
            const result = await selectPollDecision({
                guildId: interaction.guildId,
                pollId,
                selectedDate: interaction.values[0]!,
                userId: interaction.user.id,
                now: new Date(),
            }, createPollClosingDependencies(interaction.guild));
            const message = result.outcome === "CLOSED"
                ? "Dia definido. O resultado foi atualizado."
                : result.outcome === "ALREADY_DECIDED"
                    ? "O dia desta sondagem já foi definido e não pode ser alterado."
                    : result.outcome === "INVALID_CANDIDATE"
                        ? "A data selecionada não é uma candidata válida."
                        : result.outcome === "NOT_FOUND"
                            ? "Esta sondagem não pertence a esta guilda ou não existe."
                            : "Esta sondagem não aguarda uma decisão administrativa.";
            await interaction.editReply(message);
        } catch (error) {
            if (error instanceof PollClosingError) {
                await interaction.editReply("O dia foi salvo, mas o resultado não pôde ser atualizado.");
                return;
            }
            console.error(`Unexpected administrative decision failure for poll ${pollId}`, error);
            await interaction.editReply("Não foi possível definir o dia agora.");
        }
    },
});
