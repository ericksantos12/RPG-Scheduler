export type PollDecisionResponse = {
    userId: string;
    selectedDates: string[];
};

export type PollDecisionInput = {
    candidateDates: string[];
    participantIds: string[];
    responses: PollDecisionResponse[];
};

export type DayAvailability = {
    date: string;
    availableCount: number;
    percentage: number;
};

type PollDecisionCommon = {
    availability: DayAvailability[];
    absentUserIds: string[];
    decisionMaxCount: number;
};

export type PollDecision = PollDecisionCommon & ({
    type: "UNANIMOUS";
    selectedDate: string;
    candidates: [];
} | {
    type: "ADMIN_FULL_CONSENSUS_TIE" | "ADMIN_NO_CONSENSUS";
    selectedDate: null;
    candidates: DayAvailability[];
});

export function decidePoll(input: PollDecisionInput): PollDecision {
    validateInput(input);

    const participantCount = input.participantIds.length;
    const respondingUserIds = new Set(input.responses.map(response => response.userId));
    const availability = input.candidateDates.map(date => {
        const availableCount = input.responses.reduce(
            (count, response) => count + Number(response.selectedDates.includes(date)),
            0,
        );
        return {
            date,
            availableCount,
            percentage: Math.round((availableCount / participantCount) * 1_000) / 10,
        };
    });
    const unanimous = availability.filter(day => day.availableCount === participantCount);
    const decisionMaxCount = Math.max(...availability.map(day => day.availableCount));
    const common = {
        availability,
        absentUserIds: input.participantIds.filter(userId => !respondingUserIds.has(userId)),
        decisionMaxCount,
    };

    if (unanimous.length === 1) {
        return {
            ...common,
            type: "UNANIMOUS",
            selectedDate: unanimous[0]!.date,
            candidates: [],
        };
    }

    const candidates = unanimous.length > 1
        ? unanimous
        : availability.filter(day => day.availableCount === decisionMaxCount);
    return {
        ...common,
        type: unanimous.length > 1 ? "ADMIN_FULL_CONSENSUS_TIE" : "ADMIN_NO_CONSENSUS",
        selectedDate: null,
        candidates,
    };
}

function validateInput(input: PollDecisionInput) {
    if (input.candidateDates.length < 1
        || input.candidateDates.length > 7
        || new Set(input.candidateDates).size !== input.candidateDates.length
        || input.candidateDates.some(date => !isCalendarDate(date))) {
        throw new RangeError("candidateDates must contain one to seven distinct calendar dates");
    }
    if (input.participantIds.length < 1
        || input.participantIds.length > 25
        || new Set(input.participantIds).size !== input.participantIds.length
        || input.participantIds.some(userId => !userId)) {
        throw new RangeError("participantIds must contain one to twenty-five distinct users");
    }

    const participants = new Set(input.participantIds);
    const responseUserIds = input.responses.map(response => response.userId);
    if (new Set(responseUserIds).size !== responseUserIds.length
        || input.responses.some(response => !participants.has(response.userId))
        || input.responses.some(response => response.selectedDates.length < 1)
        || input.responses.some(response => new Set(response.selectedDates).size !== response.selectedDates.length)
        || input.responses.some(response => response.selectedDates.some(date => !input.candidateDates.includes(date)))) {
        throw new RangeError("responses must be unique and contain only snapshot participants and dates");
    }
}

function isCalendarDate(value: string) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const [, year, month, day] = match.map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day!));
    return date.getUTCFullYear() === year
        && date.getUTCMonth() + 1 === month
        && date.getUTCDate() === day;
}
