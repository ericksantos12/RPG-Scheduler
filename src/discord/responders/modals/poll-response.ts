import { prisma } from "#database";
import { createResponder } from "#base";
import { createPollMessageComponents, formatPollCandidateDate } from "../../commands/poll.js";
import { pollResponseErrorMessage } from "../buttons/poll-response.js";
import { PollResponseError, submitPollAvailability } from "../../../functions/poll-response.js";
import { prismaPollResponseRepository } from "../../../functions/prisma-poll-response.js";
import { ResponderType } from "@constatic/base";
import type { Client } from "discord.js";
import { z } from "zod";

const pollIdSchema = z.string().cuid();

createResponder({
    customId: "poll/submit/:pollId",
    types: [ResponderType.Modal, ResponderType.ModalComponent],
    cache: "cached",
    parse: params => ({ pollId: pollIdSchema.parse(params.pollId) }),
    async run(interaction, { pollId }) {
        try {
            const result = await submitPollAvailability({
                pollId,
                userId: interaction.user.id,
                guildId: interaction.guildId,
                now: new Date(),
                selectedDates: [...interaction.fields.getStringSelectValues("dates")],
            }, prismaPollResponseRepository);
            const formattedDates = result.selectedDates.map(formatPollCandidateDate).join(", ");

            await interaction.reply({
                flags: ["Ephemeral"],
                content: `Disponibilidade salva: ${formattedDates}.`,
            });
            await updatePublicProgress(interaction.client, pollId, result.responseCount);
        } catch (error) {
            if (error instanceof PollResponseError) {
                await interaction.reply({ flags: ["Ephemeral"], content: pollResponseErrorMessage(error) });
                return;
            }
            throw error;
        }
    },
});

async function updatePublicProgress(client: Client<true>, pollId: string, responseCount: number) {
    const poll = await prisma.poll.findUnique({
        where: { id: pollId },
        select: {
            id: true,
            closesAt: true,
            candidateDates: true,
            pollChannelId: true,
            messageId: true,
            participants: { select: { userId: true } },
        },
    });
    if (!poll?.messageId) return;

    try {
        const channel = await client.channels.fetch(poll.pollChannelId);
        if (!channel?.isSendable()) return;
        const message = await channel.messages.fetch(poll.messageId);
        const participantIds = poll.participants.map(participant => participant.userId);
        await message.edit({
            components: createPollMessageComponents({ ...poll, participantIds }, responseCount),
            allowedMentions: { parse: [], users: participantIds },
        });
    } catch (error) {
        console.error("Failed to update poll response progress", error);
    }
}
