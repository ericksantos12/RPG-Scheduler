import { calculatePollSchedule, type PollScheduleInput, type ScheduledPollCycle } from "./poll-schedule.js";

export type PollSchedulerStatus =
    | "PUBLISHING"
    | "OPEN"
    | "PUBLICATION_FAILED"
    | "CLOSING"
    | "AWAITING_ADMIN_DECISION"
    | "CLOSED"
    | "EXPIRED";

export type PollSchedulerPoll = {
    id: string;
    guildId: string;
    cycleKey: string;
    status: PollSchedulerStatus;
    activeGuildId: string | null;
    closesAt: Date;
    scheduledOpenAt: Date | null;
    resultChannelId: string;
    resultMessageId: string | null;
    blockedCycleKey: string | null;
    blockedNoticeMessageId: string | null;
    blockedNoticeAt: Date | null;
    updatedAt: Date;
};

type NullableScheduleConfiguration = {
    [Key in keyof Omit<PollScheduleInput, "now">]: PollScheduleInput[Key] | null;
};

export type PollSchedulerGuild = {
    guildId: string;
    configuration: NullableScheduleConfiguration;
};

export type PollSchedulerRepository = {
    findPollsToProcess(now: Date): Promise<PollSchedulerPoll[]>;
    findExpiredPublications(now: Date): Promise<PollSchedulerPoll[]>;
    findGuildSchedules(): Promise<PollSchedulerGuild[]>;
    findPollByCycle(guildId: string, cycleKey: string): Promise<PollSchedulerPoll | null>;
    findActivePoll(guildId: string): Promise<PollSchedulerPoll | null>;
    findPollById(pollId: string): Promise<PollSchedulerPoll | null>;
    claimBlockedNotice(
        pollId: string,
        cycleKey: string,
        expectedUpdatedAt: Date,
        claimedAt: Date,
    ): Promise<boolean>;
    markBlockedNoticePublished(
        pollId: string,
        cycleKey: string,
        messageId: string,
        publishedAt: Date,
    ): Promise<void>;
};

type SchedulerErrorItem = { id: string; guildId: string };

export type PollSchedulerDependencies = {
    repository: PollSchedulerRepository;
    processPoll: (poll: PollSchedulerPoll, now: Date) => Promise<void>;
    recoverExpiredPublication: (poll: PollSchedulerPoll, now: Date) => Promise<"OPEN" | "EXPIRED">;
    openPoll: (guildId: string, cycle: ScheduledPollCycle, now: Date) => Promise<void>;
    findBlockedNotice: (poll: PollSchedulerPoll, marker: string) => Promise<string | null>;
    publishBlockedNotice: (poll: PollSchedulerPoll, cycleKey: string, marker: string) => Promise<string>;
    reportError?: (item: SchedulerErrorItem, error: unknown) => void;
};

const blockedNoticeClaimMilliseconds = 30_000;

export async function processPollSchedulerTick(
    input: { now: Date },
    dependencies: PollSchedulerDependencies,
) {
    const polls = await dependencies.repository.findPollsToProcess(input.now);
    for (const poll of polls) {
        await isolate(poll, dependencies, () => dependencies.processPoll(poll, input.now));
    }

    const expiredPublications = await dependencies.repository.findExpiredPublications(input.now);
    for (const poll of expiredPublications) {
        await isolate(poll, dependencies, async () => {
            const status = await dependencies.recoverExpiredPublication(poll, input.now);
            if (status === "OPEN") await dependencies.processPoll(poll, input.now);
        });
    }

    const guilds = await dependencies.repository.findGuildSchedules();
    for (const guild of guilds) {
        await isolate({ id: guild.guildId, guildId: guild.guildId }, dependencies, async () => {
            const schedule = calculateGuildSchedule(guild, input.now);
            if (schedule.state !== "DUE") return;
            await processDueOpening(guild.guildId, schedule, input.now, dependencies);
        });
    }
}

function calculateGuildSchedule(guild: PollSchedulerGuild, now: Date) {
    const entries = Object.entries(guild.configuration);
    const missing = entries.filter(([, value]) => value === null).map(([key]) => key);
    if (missing.length > 0) throw new Error(`Incomplete schedule configuration: ${missing.join(", ")}`);
    return calculatePollSchedule({ now, ...guild.configuration } as PollScheduleInput);
}

async function processDueOpening(
    guildId: string,
    cycle: ScheduledPollCycle,
    now: Date,
    dependencies: PollSchedulerDependencies,
) {
    const existingCycle = await dependencies.repository.findPollByCycle(guildId, cycle.cycleKey);
    if (existingCycle) {
        if (existingCycle.status === "PUBLISHING" || existingCycle.status === "PUBLICATION_FAILED") {
            await dependencies.openPoll(guildId, cycle, now);
        }
        return;
    }

    const activePoll = await dependencies.repository.findActivePoll(guildId);
    if (activePoll) {
        if (activePoll.status === "AWAITING_ADMIN_DECISION") {
            await reconcileBlockedNotice(activePoll, cycle.cycleKey, now, dependencies);
        }
        return;
    }

    await dependencies.openPoll(guildId, cycle, now);
}

async function reconcileBlockedNotice(
    poll: PollSchedulerPoll,
    cycleKey: string,
    now: Date,
    dependencies: PollSchedulerDependencies,
) {
    if (poll.blockedCycleKey === cycleKey && poll.blockedNoticeMessageId) return;
    const marker = `poll/blocked/${poll.id}/${cycleKey}`;
    let ownsPublication = false;

    if (poll.blockedCycleKey !== cycleKey) {
        ownsPublication = await dependencies.repository.claimBlockedNotice(
            poll.id,
            cycleKey,
            poll.updatedAt,
            now,
        );
        if (!ownsPublication) return;
        poll = await dependencies.repository.findPollById(poll.id) ?? poll;
    } else {
        const existingMessageId = await dependencies.findBlockedNotice(poll, marker);
        if (existingMessageId) {
            await dependencies.repository.markBlockedNoticePublished(poll.id, cycleKey, existingMessageId, now);
            return;
        }

        const stale = now.getTime() - poll.updatedAt.getTime() >= blockedNoticeClaimMilliseconds;
        if (!stale) return;
        ownsPublication = await dependencies.repository.claimBlockedNotice(
            poll.id,
            cycleKey,
            poll.updatedAt,
            now,
        );
        if (!ownsPublication) return;
        poll = await dependencies.repository.findPollById(poll.id) ?? poll;
    }

    const existingMessageId = await dependencies.findBlockedNotice(poll, marker);
    const messageId = existingMessageId ?? await dependencies.publishBlockedNotice(poll, cycleKey, marker);
    await dependencies.repository.markBlockedNoticePublished(poll.id, cycleKey, messageId, now);
}

async function isolate(
    item: SchedulerErrorItem,
    dependencies: Pick<PollSchedulerDependencies, "reportError">,
    action: () => Promise<void>,
) {
    try {
        await action();
    } catch (error) {
        dependencies.reportError?.(item, error);
    }
}

export function startPollScheduler(dependencies: {
    runTick: () => Promise<void>;
    reportError?: (error: unknown) => void;
    intervalMilliseconds?: number;
    setInterval?: (callback: () => void, delay: number) => unknown;
    clearInterval?: (handle: unknown) => void;
}) {
    const intervalMilliseconds = Math.min(dependencies.intervalMilliseconds ?? 60_000, 60_000);
    const setInterval = dependencies.setInterval
        ?? ((callback: () => void, delay: number) => globalThis.setInterval(callback, delay));
    const clearInterval = dependencies.clearInterval
        ?? (handle => globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>));
    let running = false;

    const run = async () => {
        if (running) return;
        running = true;
        try {
            await dependencies.runTick();
        } catch (error) {
            dependencies.reportError?.(error);
        } finally {
            running = false;
        }
    };

    void run();
    const handle = setInterval(() => { void run(); }, intervalMilliseconds);
    return () => clearInterval(handle);
}
