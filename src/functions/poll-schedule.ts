import {
    addLocalDays,
    calculatePollCycle,
    getLocalDateTime,
    getLocalWeekday,
    localDateTimeToInstant,
    type PollCycle,
} from "./poll-cycle.js";

export type PollScheduleInput = {
    now: Date;
    timezone: string;
    pollSendDay: number;
    pollSendHour: number;
    pollSendMinute: number;
    pollCloseDay: number;
    pollCloseHour: number;
    pollCloseMinute: number;
};

export type ScheduledPollCycle = PollCycle & {
    scheduledOpenAt: Date;
};

export type PollSchedule =
    | ({ state: "DUE" } & ScheduledPollCycle)
    | ({ state: "WAITING"; expiredCycle: ScheduledPollCycle } & ScheduledPollCycle);

export function calculatePollSchedule(input: PollScheduleInput): PollSchedule {
    validateOpening(input);

    const localNow = getLocalDateTime(input.now, input.timezone);
    const daysSinceOpening = (getLocalWeekday(localNow) - input.pollSendDay + 7) % 7;
    let openingDate = addLocalDays(localNow, -daysSinceOpening);
    let scheduledOpenAt = localDateTimeToInstant({
        ...openingDate,
        hour: input.pollSendHour,
        minute: input.pollSendMinute,
    }, input.timezone);

    if (scheduledOpenAt.getTime() > input.now.getTime()) {
        openingDate = addLocalDays(openingDate, -7);
        scheduledOpenAt = localDateTimeToInstant({
            ...openingDate,
            hour: input.pollSendHour,
            minute: input.pollSendMinute,
        }, input.timezone);
    }

    const latestCycle = cycleAt(scheduledOpenAt, input);
    if (input.now.getTime() < latestCycle.closesAt.getTime()) {
        return { state: "DUE", ...latestCycle };
    }

    const nextOpeningDate = addLocalDays(openingDate, 7);
    const nextOpenAt = localDateTimeToInstant({
        ...nextOpeningDate,
        hour: input.pollSendHour,
        minute: input.pollSendMinute,
    }, input.timezone);

    return {
        state: "WAITING",
        ...cycleAt(nextOpenAt, input),
        expiredCycle: latestCycle,
    };
}

function cycleAt(scheduledOpenAt: Date, input: PollScheduleInput): ScheduledPollCycle {
    return {
        scheduledOpenAt,
        ...calculatePollCycle({
            now: scheduledOpenAt,
            timezone: input.timezone,
            pollSendDay: input.pollSendDay,
            pollCloseDay: input.pollCloseDay,
            pollCloseHour: input.pollCloseHour,
            pollCloseMinute: input.pollCloseMinute,
        }),
    };
}

function validateOpening(input: PollScheduleInput) {
    if (!Number.isInteger(input.pollSendHour) || input.pollSendHour < 0 || input.pollSendHour > 23) {
        throw new RangeError("pollSendHour must be between 0 and 23");
    }
    if (!Number.isInteger(input.pollSendMinute) || input.pollSendMinute < 0 || input.pollSendMinute > 59) {
        throw new RangeError("pollSendMinute must be between 0 and 59");
    }
}
