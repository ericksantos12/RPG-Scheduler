import { prisma } from "#database";
import {
    PollResponseError,
    type PollResponseRecord,
    type PollResponseRepository,
    type PollResponseRequest,
} from "./poll-response.js";

export const prismaPollResponseRepository: PollResponseRepository = {
    async findForParticipant(input) {
        const poll = await prisma.poll.findUnique({
            where: { id: input.pollId },
            include: {
                participants: {
                    where: { userId: input.userId },
                    include: { response: true },
                },
                _count: { select: { participants: true } },
            },
        });
        if (!poll) return null;
        const responseCount = await prisma.pollResponse.count({ where: { pollId: input.pollId } });
        return toResponseRecord(poll, responseCount);
    },

    async saveResponse(input) {
        return prisma.$transaction(async transaction => {
            const poll = await transaction.poll.findUnique({
                where: { id: input.pollId },
                include: {
                    participants: {
                        where: { userId: input.userId },
                        include: { response: true },
                    },
                    _count: { select: { participants: true } },
                },
            });
            if (!poll) throw new PollResponseError("NOT_FOUND");
            assertTransactionalEligibility(poll, input);

            await transaction.pollResponse.upsert({
                where: { pollId_userId: { pollId: input.pollId, userId: input.userId } },
                create: {
                    participant: {
                        connect: { pollId_userId: { pollId: input.pollId, userId: input.userId } },
                    },
                    selectedDates: input.selectedDates,
                },
                update: { selectedDates: input.selectedDates },
            });
            const responseCount = await transaction.pollResponse.count({ where: { pollId: input.pollId } });

            return {
                pollId: poll.id,
                guildId: poll.guildId,
                status: poll.status,
                closesAt: poll.closesAt,
                candidateDates: [...poll.candidateDates],
                selectedDates: [...input.selectedDates],
                isParticipant: true,
                responseCount,
                participantCount: poll._count.participants,
            };
        });
    },
};

type ResponsePoll = Awaited<ReturnType<typeof loadResponsePoll>>;

async function loadResponsePoll(pollId: string, userId: string) {
    return prisma.poll.findUnique({
        where: { id: pollId },
        include: {
            participants: { where: { userId }, include: { response: true } },
            _count: { select: { participants: true } },
        },
    });
}

function toResponseRecord(poll: NonNullable<ResponsePoll>, responseCount: number): PollResponseRecord {
    const participant = poll.participants[0];
    return {
        pollId: poll.id,
        guildId: poll.guildId,
        status: poll.status,
        closesAt: poll.closesAt,
        candidateDates: [...poll.candidateDates],
        selectedDates: [...(participant?.response?.selectedDates ?? [])],
        isParticipant: Boolean(participant),
        responseCount,
        participantCount: poll._count.participants,
    };
}

function assertTransactionalEligibility(poll: NonNullable<ResponsePoll>, input: PollResponseRequest & { selectedDates: string[] }) {
    if (poll.guildId !== input.guildId) throw new PollResponseError("WRONG_GUILD");
    if (poll.status !== "OPEN") throw new PollResponseError("NOT_OPEN");
    if (input.now.getTime() >= poll.closesAt.getTime()) throw new PollResponseError("CLOSED");
    if (!poll.participants[0]) throw new PollResponseError("NOT_PARTICIPANT");
    if (input.selectedDates.length < 1
        || new Set(input.selectedDates).size !== input.selectedDates.length
        || input.selectedDates.some(date => !poll.candidateDates.includes(date))) {
        throw new PollResponseError("INVALID_DATES");
    }
}
