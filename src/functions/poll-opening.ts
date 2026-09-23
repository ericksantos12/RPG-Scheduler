import { getGuildConfigurationStatus } from "./guild-configuration.js";
import { calculatePollCycle } from "./poll-cycle.js";
import type { ScheduledPollCycle } from "./poll-schedule.js";

export type PollOpeningStatus =
    | "PUBLISHING"
    | "OPEN"
    | "PUBLICATION_FAILED"
    | "CLOSING"
    | "AWAITING_ADMIN_DECISION"
    | "CLOSED"
    | "EXPIRED";

export type PollOpeningConfiguration = {
    pollChannelId: string;
    resultChannelId: string;
    eventVoiceChannelId: string;
    pollSendDay: number;
    pollSendHour: number;
    pollSendMinute: number;
    pollCloseDay: number;
    pollCloseHour: number;
    pollCloseMinute: number;
    eventHour: number;
    eventMinute: number;
    eventDurationMinutes: number;
    timezone: string;
};

export type PollOpeningSetup = {
    configuration: PollOpeningConfiguration | null;
    roster: string[];
};

export type PollOpeningRecord = {
    id: string;
    guildId: string;
    status: PollOpeningStatus;
    cycleKey: string;
    closesAt: Date;
    candidateDates: string[];
    pollChannelId: string;
    resultChannelId: string;
    eventVoiceChannelId: string;
    timezone: string;
    pollSendDay: number;
    pollCloseDay: number;
    pollCloseHour: number;
    pollCloseMinute: number;
    eventHour: number;
    eventMinute: number;
    eventDurationMinutes: number;
    participantIds: string[];
    allowedMentionUserIds: string[];
    messageId: string | null;
    sentAt: Date | null;
    scheduledOpenAt: Date | null;
    activeGuildId: string | null;
    expiredAt: Date | null;
    updatedAt: Date;
};

type NewPollSnapshot = Omit<
    PollOpeningRecord,
    "id" | "status" | "messageId" | "sentAt" | "activeGuildId" | "expiredAt" | "updatedAt"
>;

export type PollOpeningRepository = {
    findActive(guildId: string): Promise<PollOpeningRecord | null>;
    loadSetup(guildId: string): Promise<PollOpeningSetup>;
    createOrFind(snapshot: NewPollSnapshot): Promise<{ poll: PollOpeningRecord; created: boolean }>;
    findById(pollId: string): Promise<PollOpeningRecord | null>;
    markOpen(pollId: string, messageId: string, sentAt: Date): Promise<PollOpeningRecord>;
    markPublicationFailed(pollId: string): Promise<void>;
    claimPublication(pollId: string, expectedUpdatedAt: Date, claimedAt: Date): Promise<boolean>;
    markExpired(pollId: string, expiredAt: Date): Promise<PollOpeningRecord>;
};

export type PollOpeningGateway = {
    validate(guildId: string, setup: PollOpeningSetup): Promise<void>;
    findExistingMessage(poll: PollOpeningRecord): Promise<string | null>;
    publish(poll: PollOpeningRecord): Promise<string>;
};

export type PollOpeningDependencies = {
    repository: PollOpeningRepository;
    gateway: PollOpeningGateway;
};

export type PollOpeningErrorCode =
    | "INCOMPLETE_CONFIGURATION"
    | "INVALID_CHANNELS"
    | "INVALID_ROSTER"
    | "PUBLICATION_FAILED";

export class PollOpeningError extends Error {
    constructor(public readonly code: PollOpeningErrorCode, public readonly pending: string[] = []) {
        super(code);
        this.name = "PollOpeningError";
    }
}

const publicationLocks = new Map<string, Promise<void>>();
const stalePublicationMilliseconds = 30_000;

export async function openPoll(
    { guildId, now, cycle: explicitCycle }: { guildId: string; now: Date; cycle?: ScheduledPollCycle },
    dependencies: PollOpeningDependencies,
) {
    const activePoll = await dependencies.repository.findActive(guildId);
    if (activePoll) return openOrReconcile(activePoll, now, dependencies, false);

    const setup = await dependencies.repository.loadSetup(guildId);
    const configurationStatus = getGuildConfigurationStatus(setup.configuration, setup.roster.length);
    if (!configurationStatus.ready || !setup.configuration) {
        throw new PollOpeningError("INCOMPLETE_CONFIGURATION", configurationStatus.pending);
    }

    await dependencies.gateway.validate(guildId, setup);

    const configuration = { ...setup.configuration };
    const participantIds = [...setup.roster];
    const cycle = explicitCycle
        ? {
            scheduledOpenAt: new Date(explicitCycle.scheduledOpenAt),
            closesAt: new Date(explicitCycle.closesAt),
            candidateDates: [...explicitCycle.candidateDates],
            cycleKey: explicitCycle.cycleKey,
        }
        : {
            scheduledOpenAt: null,
            ...calculatePollCycle({
                now,
                timezone: configuration.timezone,
                pollSendDay: configuration.pollSendDay,
                pollCloseDay: configuration.pollCloseDay,
                pollCloseHour: configuration.pollCloseHour,
                pollCloseMinute: configuration.pollCloseMinute,
            }),
        };
    const snapshot: NewPollSnapshot = {
        guildId,
        ...cycle,
        pollChannelId: configuration.pollChannelId,
        resultChannelId: configuration.resultChannelId,
        eventVoiceChannelId: configuration.eventVoiceChannelId,
        timezone: configuration.timezone,
        pollSendDay: configuration.pollSendDay,
        pollCloseDay: configuration.pollCloseDay,
        pollCloseHour: configuration.pollCloseHour,
        pollCloseMinute: configuration.pollCloseMinute,
        eventHour: configuration.eventHour,
        eventMinute: configuration.eventMinute,
        eventDurationMinutes: configuration.eventDurationMinutes,
        participantIds,
        allowedMentionUserIds: [...participantIds],
    };
    const { poll, created } = await dependencies.repository.createOrFind(snapshot);
    return openOrReconcile(poll, now, dependencies, created);
}

export async function recoverExpiredPollPublication(
    poll: PollOpeningRecord,
    now: Date,
    dependencies: PollOpeningDependencies,
) {
    if (poll.status === "EXPIRED") return poll;
    if (poll.status !== "PUBLISHING" && poll.status !== "PUBLICATION_FAILED") return poll;

    const current = await dependencies.repository.findById(poll.id) ?? poll;
    if (current.status === "EXPIRED") return current;
    if (current.status !== "PUBLISHING" && current.status !== "PUBLICATION_FAILED") return current;

    const existingMessageId = await dependencies.gateway.findExistingMessage(current);
    if (existingMessageId) return dependencies.repository.markOpen(current.id, existingMessageId, now);
    return dependencies.repository.markExpired(current.id, now);
}

async function openOrReconcile(
    poll: PollOpeningRecord,
    now: Date,
    dependencies: PollOpeningDependencies,
    ownsPublication: boolean,
) {
    if (poll.status !== "PUBLISHING" && poll.status !== "PUBLICATION_FAILED") return poll;

    return withPublicationLock(poll.id, async () => {
        const current = await dependencies.repository.findById(poll.id);
        if (!current) throw new PollOpeningError("PUBLICATION_FAILED");
        if (current.status !== "PUBLISHING" && current.status !== "PUBLICATION_FAILED") return current;

        try {
            const existingMessageId = await dependencies.gateway.findExistingMessage(current);
            if (existingMessageId) {
                return await dependencies.repository.markOpen(current.id, existingMessageId, now);
            }

            if (!ownsPublication) {
                const isStale = now.getTime() - current.updatedAt.getTime() >= stalePublicationMilliseconds;
                if (current.status !== "PUBLICATION_FAILED" && !isStale) return current;

                ownsPublication = await dependencies.repository.claimPublication(current.id, current.updatedAt, now);
                if (!ownsPublication) return await dependencies.repository.findById(current.id) ?? current;
            }

            const messageId = await dependencies.gateway.publish(current);
            return await dependencies.repository.markOpen(current.id, messageId, now);
        } catch {
            if (ownsPublication) await dependencies.repository.markPublicationFailed(current.id);
            throw new PollOpeningError("PUBLICATION_FAILED");
        }
    });
}

async function withPublicationLock<T>(pollId: string, action: () => Promise<T>) {
    const previous = publicationLocks.get(pollId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const tail = previous.then(() => gate);
    publicationLocks.set(pollId, tail);

    await previous;
    try {
        return await action();
    } finally {
        release();
        if (publicationLocks.get(pollId) === tail) publicationLocks.delete(pollId);
    }
}
