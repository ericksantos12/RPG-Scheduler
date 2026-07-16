import { createResponder } from "#base";
import { closePoll, PollClosingError } from "../../../functions/poll-closing.js";
import { createPollClosingDependencies } from "../../commands/poll.js";
import { ResponderType } from "@constatic/base";
import { createContainer, createTextDisplay } from "@magicyan/discord";
import { PermissionFlagsBits } from "discord.js";
import { z } from "zod";

const pollIdSchema = z.string().cuid();

createResponder({
    customId: "poll/close-confirm/:pollId",
    types: [ResponderType.Button],
    cache: "cached",
    parse: params => ({ pollId: pollIdSchema.parse(params.pollId) }),
    async run(interaction, { pollId }) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para fechar sondagens nesta mesa." });
            return;
        }

        await interaction.deferUpdate();
        try {
            const result = await closePoll({
                guildId: interaction.guildId,
                pollId,
                now: new Date(),
                confirmed: true,
            }, createPollClosingDependencies(interaction.guild));
            const resultLink = result.poll?.resultMessageId
                ? `\nhttps://discord.com/channels/${result.poll.guildId}/${result.poll.resultChannelId}/${result.poll.resultMessageId}`
                : "";
            const message = result.outcome === "NOT_FOUND"
                ? "Esta sondagem não pertence a esta guilda ou não existe mais."
                : result.outcome === "CLOSING"
                    ? "Outro processo já está fechando esta sondagem."
                    : result.outcome === "AWAITING_ADMIN_DECISION"
                        ? `Sondagem fechada. Uma decisão administrativa é necessária.${resultLink}`
                        : result.outcome === "CLOSED"
                            ? `Sondagem encerrada.${resultLink}`
                            : "Esta sondagem não está aberta para fechamento.";
            await interaction.editReply({ components: confirmationResultComponents(message) });
        } catch (error) {
            if (error instanceof PollClosingError) {
                await interaction.editReply({ components: confirmationResultComponents("A decisão foi salva, mas o resultado não pôde ser publicado.") });
                return;
            }
            console.error(`Unexpected confirmed closing failure for poll ${pollId}`, error);
            await interaction.editReply({ components: confirmationResultComponents("Não foi possível fechar a sondagem agora.") });
        }
    },
});

createResponder({
    customId: "poll/close-cancel/:pollId",
    types: [ResponderType.Button],
    cache: "cached",
    parse: params => ({ pollId: pollIdSchema.parse(params.pollId) }),
    async run(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ flags: ["Ephemeral"], content: "Você não tem permissão para fechar sondagens nesta mesa." });
            return;
        }
        await interaction.update({ components: confirmationResultComponents("Fechamento cancelado. A sondagem continua aberta até o prazo.") });
    },
});

function confirmationResultComponents(message: string) {
    return [createContainer("#5865f2", createTextDisplay(message))];
}
