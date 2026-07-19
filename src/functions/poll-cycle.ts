export type PollCycleInput = {
    now: Date;
    timezone: string;
    pollSendDay: number;
    pollCloseDay: number;
    pollCloseHour: number;
    pollCloseMinute: number;
};

export type PollCycle = {
    closesAt: Date;
    candidateDates: string[];
    cycleKey: string;
};

export type LocalDate = {
    year: number;
    month: number;
    day: number;
};

export type LocalDateTime = LocalDate & {
    hour: number;
    minute: number;
    second: number;
};

export function calculatePollCycle(input: PollCycleInput): PollCycle {
    validateInput(input);

    const now = getLocalDateTime(input.now, input.timezone);
    const currentWeekday = localDateEpoch(now).getUTCDay();
    let daysUntilClose = (input.pollCloseDay - currentWeekday + 7) % 7;
    const currentMinute = now.hour * 60 + now.minute;
    const closingMinute = input.pollCloseHour * 60 + input.pollCloseMinute;

    if (daysUntilClose === 0 && currentMinute >= closingMinute) daysUntilClose = 7;

    const closingDate = addLocalDays(now, daysUntilClose);
    const closesAt = localDateTimeToInstant(
        { ...closingDate, hour: input.pollCloseHour, minute: input.pollCloseMinute },
        input.timezone,
    );
    const daysUntilOpening = (input.pollSendDay - input.pollCloseDay + 7) % 7 || 7;
    const candidateDates = Array.from(
        { length: daysUntilOpening },
        (_, index) => formatLocalDate(addLocalDays(closingDate, index + 1)),
    );

    return {
        closesAt,
        candidateDates,
        cycleKey: candidateDates[candidateDates.length - 1]!,
    };
}

export function getLocalDateTime(date: Date, timezone: string): LocalDateTime {
    const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
    });
    const parts = Object.fromEntries(
        formatter.formatToParts(date)
            .filter(part => part.type !== "literal")
            .map(part => [part.type, Number(part.value)]),
    );

    return {
        year: parts.year!,
        month: parts.month!,
        day: parts.day!,
        hour: parts.hour!,
        minute: parts.minute!,
        second: parts.second!,
    };
}

export function localDateTimeToInstant(
    local: LocalDate & { hour: number; minute: number },
    timezone: string,
) {
    const target = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    let instant = target;

    for (let attempt = 0; attempt < 6; attempt++) {
        const actual = getLocalDateTime(new Date(instant), timezone);
        const actualAsUtc = Date.UTC(
            actual.year,
            actual.month - 1,
            actual.day,
            actual.hour,
            actual.minute,
        );
        const difference = target - actualAsUtc;
        if (difference === 0) return new Date(instant);
        instant += difference;
    }

    throw new RangeError("The configured closing time does not exist in the requested timezone");
}

export function addLocalDays(date: LocalDate, days: number): LocalDate {
    const result = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
    return {
        year: result.getUTCFullYear(),
        month: result.getUTCMonth() + 1,
        day: result.getUTCDate(),
    };
}

function localDateEpoch(date: LocalDate) {
    return new Date(Date.UTC(date.year, date.month - 1, date.day));
}

export function getLocalWeekday(date: LocalDate) {
    return localDateEpoch(date).getUTCDay();
}

function formatLocalDate(date: LocalDate) {
    return [date.year, date.month, date.day]
        .map((part, index) => index === 0 ? `${part}`.padStart(4, "0") : `${part}`.padStart(2, "0"))
        .join("-");
}

function validateInput(input: PollCycleInput) {
    if (!Number.isFinite(input.now.getTime())) throw new RangeError("now must be a valid date");
    if (!Number.isInteger(input.pollSendDay) || input.pollSendDay < 0 || input.pollSendDay > 6) {
        throw new RangeError("pollSendDay must be between 0 and 6");
    }
    if (!Number.isInteger(input.pollCloseDay) || input.pollCloseDay < 0 || input.pollCloseDay > 6) {
        throw new RangeError("pollCloseDay must be between 0 and 6");
    }
    if (!Number.isInteger(input.pollCloseHour) || input.pollCloseHour < 0 || input.pollCloseHour > 23) {
        throw new RangeError("pollCloseHour must be between 0 and 23");
    }
    if (!Number.isInteger(input.pollCloseMinute) || input.pollCloseMinute < 0 || input.pollCloseMinute > 59) {
        throw new RangeError("pollCloseMinute must be between 0 and 59");
    }
}
