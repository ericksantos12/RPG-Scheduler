export type PollResponseStatus =
    | "PUBLISHING"
    | "OPEN"
    | "PUBLICATION_FAILED"
    | "CLOSING"
    | "AWAITING_ADMIN_DECISION"
    | "CLOSED"
    | "EXPIRED";

export type PollResponseRecord = {
    pollId: string;
    guildId: string;
    status: PollResponseStatus;
    closesAt: Date;
    candidateDates: string[];
    selectedDates: string[];
    isParticipant: boolean;
    responseCount: number;
    participantCount: number;
};

export type PollResponseRequest = {
    pollId: string;
    userId: string;
    guildId: string;
    now: Date;
};

export type PollResponseRepository = {
    findForParticipant(input: PollResponseRequest): Promise<PollResponseRecord | null>;
    saveResponse(input: PollResponseRequest & { selectedDates: string[] }): Promise<PollResponseRecord | null>;
};

export type PollResponseErrorCode =
    | "NOT_FOUND"
    | "WRONG_GUILD"
    | "NOT_OPEN"
    | "CLOSED"
    | "NOT_PARTICIPANT"
    | "INVALID_DATES";

export class PollResponseError extends Error {
    constructor(public readonly code: PollResponseErrorCode) {
        super(code);
        this.name = "PollResponseError";
    }
}

export async function getPollAvailability(input: PollResponseRequest, repository: PollResponseRepository) {
    const poll = await repository.findForParticipant(input);
    validateEligibility(poll, input);
    return poll!;
}

export async function submitPollAvailability(
    input: PollResponseRequest & { selectedDates: string[] },
    repository: PollResponseRepository,
) {
    const poll = await repository.findForParticipant(input);
    validateEligibility(poll, input);
    validateSelectedDates(input.selectedDates, poll!.candidateDates);

    const saved = await repository.saveResponse({ ...input, selectedDates: [...input.selectedDates] });
    validateEligibility(saved, input);
    return saved!;
}

function validateEligibility(poll: PollResponseRecord | null, input: PollResponseRequest) {
    if (!poll) throw new PollResponseError("NOT_FOUND");
    if (poll.guildId !== input.guildId) throw new PollResponseError("WRONG_GUILD");
    if (poll.status !== "OPEN") throw new PollResponseError("NOT_OPEN");
    if (input.now.getTime() >= poll.closesAt.getTime()) throw new PollResponseError("CLOSED");
    if (!poll.isParticipant) throw new PollResponseError("NOT_PARTICIPANT");
}

function validateSelectedDates(selectedDates: string[], candidateDates: string[]) {
    if (selectedDates.length < 1
        || new Set(selectedDates).size !== selectedDates.length
        || selectedDates.some(date => !candidateDates.includes(date))) {
        throw new PollResponseError("INVALID_DATES");
    }
}
