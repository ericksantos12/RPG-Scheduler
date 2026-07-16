import { decidePoll, type PollDecisionResponse } from "./poll-decision.js";

export type PollClosingStatus =
    | "PUBLISHING"
    | "OPEN"
    | "PUBLICATION_FAILED"
    | "CLOSING"
    | "AWAITING_ADMIN_DECISION"
    | "CLOSED"
    | "EXPIRED";

export type PollDecisionReason = "UNANIMOUS" | "ADMIN_FULL_CONSENSUS_TIE" | "ADMIN_NO_CONSENSUS";

export type PollClosingRecord = {
    id: string;
    guildId: string;
    cycleKey: string;
    activeGuildId: string | null;
    status: PollClosingStatus;
    closesAt: Date;
    candidateDates: string[];
    pollChannelId: string;
    resultChannelId: string;
    timezone: string;
    eventHour: number;
    eventMinute: number;
    participantIds: string[];
    responses: PollDecisionResponse[];
    messageId: string | null;
    decisionReason: PollDecisionReason | null;
    decisionCandidateDates: string[];
    decisionMaxCount: number | null;
    selectedDate: string | null;
    selectedByUserId: string | null;
    closedAt: Date | null;
    decidedAt: Date | null;
    closingLeaseUntil: Date | null;
    resultMessageId: string | null;
    resultPublishedAt: Date | null;
};

export type PersistedPollDecision = Pick<
    PollClosingRecord,
    | "status"
    | "decisionReason"
    | "decisionCandidateDates"
    | "decisionMaxCount"
    | "selectedDate"
    | "selectedByUserId"
    | "decidedAt"
>;

export type PollClosingRepository = {
    findActive(guildId: string): Promise<PollClosingRecord | null>;
    findById(pollId: string): Promise<PollClosingRecord | null>;
    claimOpen(pollId: string, claimedAt: Date, leaseUntil: Date): Promise<boolean>;
    recoverExpiredLease(pollId: string, claimedAt: Date, leaseUntil: Date): Promise<boolean>;
    readSnapshot(pollId: string): Promise<PollClosingRecord | null>;
    persistDecision(pollId: string, decision: PersistedPollDecision): Promise<PollClosingRecord>;
    selectAdministrativeDecision(
        pollId: string,
        selectedDate: string,
        selectedByUserId: string,
        decidedAt: Date,
    ): Promise<boolean>;
    markResultPublished(pollId: string, resultMessageId: string, resultPublishedAt: Date): Promise<PollClosingRecord>;
};

export type PollResultPublisher = {
    editOriginalPoll(poll: PollClosingRecord): Promise<void>;
    findExistingResult(poll: PollClosingRecord): Promise<string | null>;
    updateResult(poll: PollClosingRecord, messageId: string): Promise<void>;
    publishResult(poll: PollClosingRecord): Promise<string>;
};

export type PollClosingDependencies = {
    repository: PollClosingRepository;
    publisher: PollResultPublisher;
    leaseMilliseconds?: number;
    reportError?: (message: string, error: unknown) => void;
};

export type PollClosingOutcome =
    | "NOT_FOUND"
    | "REQUIRES_CONFIRMATION"
    | "PUBLISHING"
    | "PUBLICATION_FAILED"
    | "CLOSING"
    | "AWAITING_ADMIN_DECISION"
    | "CLOSED"
    | "EXPIRED";

export type PollClosingResult = {
    outcome: PollClosingOutcome;
    poll: PollClosingRecord | null;
};

export class PollClosingError extends Error {
    constructor(
        public readonly code: "RESULT_PUBLICATION_FAILED",
        public readonly poll: PollClosingRecord,
    ) {
        super(code);
        this.name = "PollClosingError";
    }
}

const resultPublicationLocks = new Map<string, Promise<void>>();

export async function closePoll(
    input: { guildId: string; pollId?: string; now: Date; confirmed?: boolean },
    dependencies: PollClosingDependencies,
): Promise<PollClosingResult> {
    let poll = input.pollId
        ? await dependencies.repository.findById(input.pollId)
        : await dependencies.repository.findActive(input.guildId);
    if (!poll || poll.guildId !== input.guildId) return { outcome: "NOT_FOUND", poll: null };

    if (poll.status === "PUBLISHING" || poll.status === "PUBLICATION_FAILED") {
        return { outcome: poll.status, poll };
    }
    if (poll.status === "EXPIRED") return { outcome: "EXPIRED", poll };
    if (poll.status === "CLOSED" || poll.status === "AWAITING_ADMIN_DECISION") {
        return reconcilePersistedResult(poll, input.now, dependencies);
    }
    if (poll.status === "OPEN" && input.now.getTime() < poll.closesAt.getTime() && !input.confirmed) {
        return { outcome: "REQUIRES_CONFIRMATION", poll };
    }

    const leaseUntil = new Date(input.now.getTime() + (dependencies.leaseMilliseconds ?? 30_000));
    const claimed = poll.status === "OPEN"
        ? await dependencies.repository.claimOpen(poll.id, input.now, leaseUntil)
        : poll.closingLeaseUntil !== null && poll.closingLeaseUntil.getTime() <= input.now.getTime()
            ? await dependencies.repository.recoverExpiredLease(poll.id, input.now, leaseUntil)
            : false;

    if (!claimed) {
        poll = await dependencies.repository.findById(poll.id) ?? poll;
        if ((poll.status === "CLOSED" || poll.status === "AWAITING_ADMIN_DECISION") && !poll.resultMessageId) {
            return reconcilePersistedResult(poll, input.now, dependencies);
        }
        return { outcome: poll.status === "OPEN" ? "CLOSING" : poll.status, poll };
    }

    const snapshot = await dependencies.repository.readSnapshot(poll.id);
    if (!snapshot || snapshot.status !== "CLOSING") {
        const current = await dependencies.repository.findById(poll.id) ?? poll;
        return { outcome: current.status === "OPEN" ? "CLOSING" : current.status, poll: current };
    }

    const decision = decidePoll({
        candidateDates: snapshot.candidateDates,
        participantIds: snapshot.participantIds,
        responses: snapshot.responses,
    });
    poll = await dependencies.repository.persistDecision(snapshot.id, {
        status: decision.type === "UNANIMOUS" ? "CLOSED" : "AWAITING_ADMIN_DECISION",
        decisionReason: decision.type,
        decisionCandidateDates: decision.candidates.map(candidate => candidate.date),
        decisionMaxCount: decision.decisionMaxCount,
        selectedDate: decision.selectedDate,
        selectedByUserId: null,
        decidedAt: decision.type === "UNANIMOUS" ? input.now : null,
    });

    try {
        await dependencies.publisher.editOriginalPoll(poll);
    } catch (error) {
        dependencies.reportError?.(`Failed to edit original poll ${poll.id}`, error);
    }

    return reconcilePersistedResult(poll, input.now, dependencies);
}

export type PollDecisionSelectionOutcome =
    | "NOT_FOUND"
    | "INVALID_STATUS"
    | "INVALID_CANDIDATE"
    | "ALREADY_DECIDED"
    | "CLOSED";

export async function selectPollDecision(
    input: { guildId: string; pollId: string; selectedDate: string; userId: string; now: Date },
    dependencies: PollClosingDependencies,
): Promise<{ outcome: PollDecisionSelectionOutcome; poll: PollClosingRecord | null }> {
    let poll = await dependencies.repository.findById(input.pollId);
    if (!poll || poll.guildId !== input.guildId) return { outcome: "NOT_FOUND", poll: null };
    if (poll.status === "CLOSED") return { outcome: "ALREADY_DECIDED", poll };
    if (poll.status !== "AWAITING_ADMIN_DECISION") return { outcome: "INVALID_STATUS", poll };
    if (!poll.decisionCandidateDates.includes(input.selectedDate)) {
        return { outcome: "INVALID_CANDIDATE", poll };
    }

    const selected = await dependencies.repository.selectAdministrativeDecision(
        poll.id,
        input.selectedDate,
        input.userId,
        input.now,
    );
    poll = await dependencies.repository.findById(poll.id) ?? poll;
    if (!selected) return { outcome: "ALREADY_DECIDED", poll };

    try {
        if (poll.resultMessageId) {
            await dependencies.publisher.updateResult(poll, poll.resultMessageId);
            poll = await dependencies.repository.markResultPublished(poll.id, poll.resultMessageId, input.now);
            return { outcome: "CLOSED", poll };
        }
        const reconciled = await reconcilePersistedResult(poll, input.now, dependencies);
        return { outcome: "CLOSED", poll: reconciled.poll };
    } catch (error) {
        if (error instanceof PollClosingError) throw error;
        dependencies.reportError?.(`Failed to update poll result ${poll.id}`, error);
        throw new PollClosingError("RESULT_PUBLICATION_FAILED", poll);
    }
}

async function reconcilePersistedResult(
    poll: PollClosingRecord,
    now: Date,
    dependencies: PollClosingDependencies,
): Promise<PollClosingResult> {
    return withResultPublicationLock(poll.id, async () => {
        poll = await dependencies.repository.findById(poll.id) ?? poll;
        if (poll.resultMessageId) return { outcome: poll.status as "CLOSED" | "AWAITING_ADMIN_DECISION", poll };

        try {
            const existingMessageId = await dependencies.publisher.findExistingResult(poll);
            const resultMessageId = existingMessageId ?? await dependencies.publisher.publishResult(poll);
            if (existingMessageId) await dependencies.publisher.updateResult(poll, existingMessageId);
            const published = await dependencies.repository.markResultPublished(poll.id, resultMessageId, now);
            return { outcome: published.status as "CLOSED" | "AWAITING_ADMIN_DECISION", poll: published };
        } catch (error) {
            dependencies.reportError?.(`Failed to publish poll result ${poll.id}`, error);
            throw new PollClosingError("RESULT_PUBLICATION_FAILED", poll);
        }
    });
}

async function withResultPublicationLock<T>(pollId: string, action: () => Promise<T>) {
    const previous = resultPublicationLocks.get(pollId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const tail = previous.then(() => gate);
    resultPublicationLocks.set(pollId, tail);

    await previous;
    try {
        return await action();
    } finally {
        release();
        if (resultPublicationLocks.get(pollId) === tail) resultPublicationLocks.delete(pollId);
    }
}
