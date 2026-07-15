import { createResponder } from "#base";
import { getPollAvailability, PollResponseError } from "../../../functions/poll-response.js";
import { prismaPollResponseRepository } from "../../../functions/prisma-poll-response.js";
import { formatPollCandidateDate } from "../../commands/poll.js";
import { ResponderType } from "@constatic/base";
import { createLabel, createModal } from "@magicyan/discord";
import { StringSelectMenuBuilder } from "discord.js";
import { z } from "zod";

const pollIdSchema = z.string().cuid();

createResponder({
    customId: "poll/respond/:pollId",
    types: [ResponderType.Button],
    cache: "cached",
    parse: params => ({ pollId: pollIdSchema.parse(params.pollId) }),
    async run(interaction, { pollId }) {
        try {
            const availability = await getPollAvailability({
                pollId,
                userId: interaction.user.id,
                guildId: interaction.guildId,
                now: new Date(),
            }, prismaPollResponseRepository);
            const selected = new Set(availability.selectedDates);
            const select = new StringSelectMenuBuilder()
                .setCustomId("dates")
                .setMinValues(1)
                .setMaxValues(availability.candidateDates.length)
                .addOptions(availability.candidateDates.map(date => ({
                    label: formatPollCandidateDate(date),
                    value: date,
                    default: selected.has(date),
                })));
            const modal = createModal(
                `poll/submit/${pollId}`,
                "Informar disponibilidade",
                createLabel("Datas disponíveis", "Selecione todos os dias em que você pode participar.", select),
            );

            await interaction.showModal(modal);
        } catch (error) {
            if (error instanceof PollResponseError) {
                await interaction.reply({ flags: ["Ephemeral"], content: pollResponseErrorMessage(error) });
                return;
            }
            throw error;
        }
    },
});

export function pollResponseErrorMessage(error: PollResponseError) {
    if (error.code === "NOT_PARTICIPANT") return "Você não faz parte dos participantes desta sondagem.";
    if (error.code === "CLOSED") return "O prazo para responder esta sondagem já terminou.";
    if (error.code === "NOT_OPEN") return "Esta sondagem não está aberta para respostas.";
    if (error.code === "INVALID_DATES") return "As datas selecionadas não são válidas para esta sondagem.";
    return "Esta sondagem não está disponível nesta guilda.";
}
