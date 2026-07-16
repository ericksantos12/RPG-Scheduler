import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    closePoll,
    PollClosingError,
    selectPollDecision,
    type PollClosingDependencies,
    type PollClosingRecord,
    type PollClosingRepository,
    type PollResultPublisher,
} from "./poll-closing.js";

const now = new Date("2026-07-20T23:00:00Z");

describe("closePoll", () => {
    it("requires confirmation before the deadline without mutating the poll", async () => {
        const repository = new FakePollClosingRepository(pollRecord({ closesAt: new Date("2026-07-21T00:00:00Z") }));

        const result = await closePoll({ guildId: "guild", now }, dependencies(repository));

        assert.equal(result.outcome, "REQUIRES_CONFIRMATION");
        assert.equal(repository.writeCount, 0);
        assert.equal(repository.poll.status, "OPEN");
    });

    it("closes early without changing the configured cycle or candidate dates", async () => {
        const repository = new FakePollClosingRepository(pollRecord({
            closesAt: new Date("2026-07-19T23:00:00Z"),
            cycleKey: "2026-07-24",
            candidateDates: [
                "2026-07-20",
                "2026-07-21",
                "2026-07-22",
                "2026-07-23",
                "2026-07-24",
            ],
        }));

        await closePoll({ guildId: "guild", pollId: "poll-1", now, confirmed: true }, dependencies(repository));

        assert.equal(repository.poll.cycleKey, "2026-07-24");
        assert.deepEqual(repository.poll.candidateDates, [
            "2026-07-20",
            "2026-07-21",
            "2026-07-22",
            "2026-07-23",
            "2026-07-24",
        ]);
    });

    it("claims an open poll and closes a unique unanimous result", async () => {
        const repository = new FakePollClosingRepository(pollRecord());

        const result = await closePoll({ guildId: "guild", now }, dependencies(repository));

        assert.equal(result.outcome, "CLOSED");
        assert.equal(repository.poll.status, "CLOSED");
        assert.equal(repository.poll.selectedDate, "2026-07-21");
        assert.equal(repository.poll.decisionReason, "UNANIMOUS");
        assert.equal(repository.poll.activeGuildId, null);
        assert.equal(repository.poll.closingLeaseUntil, null);
        assert.equal(repository.poll.resultMessageId, "result-1");
        assert.deepEqual(repository.writeOrder, ["claim", "decision", "published"]);
    });

    it("persists tied candidates and retains the active guild while awaiting an administrator", async () => {
        const repository = new FakePollClosingRepository(pollRecord({
            responses: [
                { userId: "one", selectedDates: ["2026-07-21"] },
                { userId: "two", selectedDates: ["2026-07-21"] },
            ],
        }));

        const result = await closePoll({ guildId: "guild", now }, dependencies(repository));

        assert.equal(result.outcome, "AWAITING_ADMIN_DECISION");
        assert.equal(repository.poll.status, "AWAITING_ADMIN_DECISION");
        assert.equal(repository.poll.decisionReason, "ADMIN_NO_CONSENSUS");
        assert.deepEqual(repository.poll.decisionCandidateDates, ["2026-07-21"]);
        assert.equal(repository.poll.decisionMaxCount, 2);
        assert.equal(repository.poll.activeGuildId, "guild");
        assert.equal(repository.poll.closingLeaseUntil, null);
    });

    it("does not recover a closing lease before it expires", async () => {
        const repository = new FakePollClosingRepository(pollRecord({
            status: "CLOSING",
            closingLeaseUntil: new Date("2026-07-20T23:00:01Z"),
        }));

        const result = await closePoll({ guildId: "guild", now }, dependencies(repository));

        assert.equal(result.outcome, "CLOSING");
        assert.equal(repository.snapshotReads, 0);
        assert.equal(repository.writeCount, 0);
    });

    it("recovers an expired closing lease and finishes the decision", async () => {
        const repository = new FakePollClosingRepository(pollRecord({
            status: "CLOSING",
            closedAt: new Date("2026-07-20T22:59:00Z"),
            closingLeaseUntil: new Date("2026-07-20T22:59:59Z"),
        }));

        const result = await closePoll({ guildId: "guild", now }, dependencies(repository));

        assert.equal(result.outcome, "CLOSED");
        assert.equal(repository.poll.closedAt?.toISOString(), "2026-07-20T22:59:00.000Z");
        assert.deepEqual(repository.writeOrder.slice(0, 2), ["recover", "decision"]);
    });

    it("returns the winning concurrent state without reading responses", async () => {
        const repository = new FakePollClosingRepository(pollRecord());
        repository.claimSucceeds = false;

        const result = await closePoll({ guildId: "guild", now }, dependencies(repository));

        assert.equal(result.outcome, "CLOSING");
        assert.equal(repository.snapshotReads, 0);
    });

    it("reconciles a persisted decision without recalculating responses", async () => {
        const repository = new FakePollClosingRepository(decidedPoll({ resultMessageId: null }));
        const publisher = new FakePollResultPublisher();
        publisher.existingMessageId = "existing-result";

        const result = await closePoll({ guildId: "guild", now }, dependencies(repository, publisher));

        assert.equal(result.outcome, "CLOSED");
        assert.equal(repository.snapshotReads, 0);
        assert.equal(repository.poll.resultMessageId, "existing-result");
        assert.deepEqual(publisher.updated, ["existing-result"]);
        assert.equal(publisher.published.length, 0);
    });

    it("publishes one result for concurrent retries of a persisted decision", async () => {
        const repository = new FakePollClosingRepository(decidedPoll({ resultMessageId: null }));
        const publisher = new FakePollResultPublisher();
        publisher.publishDelay = 10;

        const [first, second] = await Promise.all([
            closePoll({ guildId: "guild", now }, dependencies(repository, publisher)),
            closePoll({ guildId: "guild", now }, dependencies(repository, publisher)),
        ]);

        assert.equal(first.poll?.resultMessageId, "result-1");
        assert.equal(second.poll?.resultMessageId, "result-1");
        assert.equal(publisher.published.length, 1);
    });

    it("keeps the persisted decision when result publication fails and retries it later", async () => {
        const repository = new FakePollClosingRepository(pollRecord());
        const publisher = new FakePollResultPublisher();
        publisher.publishError = new Error("Discord unavailable");

        await assert.rejects(
            () => closePoll({ guildId: "guild", now }, dependencies(repository, publisher)),
            (error: unknown) => error instanceof PollClosingError && error.code === "RESULT_PUBLICATION_FAILED",
        );
        assert.equal(repository.poll.status, "CLOSED");
        assert.equal(repository.poll.decisionReason, "UNANIMOUS");
        assert.equal(repository.poll.resultMessageId, null);

        publisher.publishError = null;
        const result = await closePoll({ guildId: "guild", now }, dependencies(repository, publisher));

        assert.equal(result.outcome, "CLOSED");
        assert.equal(repository.snapshotReads, 1);
        assert.equal(repository.poll.resultMessageId, "result-1");
    });

    it("does not roll back a decision when editing the original poll fails", async () => {
        const repository = new FakePollClosingRepository(pollRecord());
        const publisher = new FakePollResultPublisher();
        publisher.editError = new Error("Missing original message");

        const result = await closePoll({ guildId: "guild", now }, dependencies(repository, publisher));

        assert.equal(result.outcome, "CLOSED");
        assert.equal(repository.poll.status, "CLOSED");
        assert.equal(repository.poll.resultMessageId, "result-1");
    });

    it("reports opening and decided states without trying to claim them", async () => {
        for (const status of ["PUBLISHING", "PUBLICATION_FAILED", "AWAITING_ADMIN_DECISION", "CLOSED"] as const) {
            const repository = new FakePollClosingRepository(status === "CLOSED"
                ? decidedPoll({ status })
                : status === "AWAITING_ADMIN_DECISION"
                    ? awaitingPoll()
                    : pollRecord({ status }));

            const result = await closePoll({ guildId: "guild", now }, dependencies(repository));

            assert.equal(result.outcome, status);
            assert.equal(repository.writeOrder.includes("claim"), false);
        }
    });
});

describe("selectPollDecision", () => {
    it("persists the first valid administrative choice and keeps the poll snapshot", async () => {
        const repository = new FakePollClosingRepository(awaitingPoll());
        const publisher = new FakePollResultPublisher();

        const result = await selectPollDecision({
            guildId: "guild",
            pollId: "poll-1",
            selectedDate: "2026-07-21",
            userId: "admin-one",
            now,
        }, dependencies(repository, publisher));

        assert.equal(result.outcome, "CLOSED");
        assert.equal(repository.poll.selectedDate, "2026-07-21");
        assert.equal(repository.poll.selectedByUserId, "admin-one");
        assert.equal(repository.poll.activeGuildId, null);
        assert.equal(repository.poll.cycleKey, "2026-07-24");
        assert.deepEqual(repository.poll.candidateDates, ["2026-07-21", "2026-07-22"]);
        assert.deepEqual(publisher.updated, ["result-1"]);
    });

    it("does not overwrite the first choice when another administrator submits later", async () => {
        const repository = new FakePollClosingRepository(awaitingPoll());
        const publisher = new FakePollResultPublisher();

        await Promise.all([
            selectPollDecision({
                guildId: "guild",
                pollId: "poll-1",
                selectedDate: "2026-07-21",
                userId: "admin-one",
                now,
            }, dependencies(repository, publisher)),
            selectPollDecision({
                guildId: "guild",
                pollId: "poll-1",
                selectedDate: "2026-07-22",
                userId: "admin-two",
                now,
            }, dependencies(repository, publisher)),
        ]);

        assert.equal(repository.poll.selectedDate, "2026-07-21");
        assert.equal(repository.poll.selectedByUserId, "admin-one");
        assert.equal(repository.administrativeDecisionWrites, 1);
    });

    it("reconciles an unpersisted pending result message after the choice", async () => {
        const repository = new FakePollClosingRepository(awaitingPoll({ resultMessageId: null }));
        const publisher = new FakePollResultPublisher();
        publisher.existingMessageId = "pending-result";

        const result = await selectPollDecision({
            guildId: "guild",
            pollId: "poll-1",
            selectedDate: "2026-07-21",
            userId: "admin",
            now,
        }, dependencies(repository, publisher));

        assert.equal(result.outcome, "CLOSED");
        assert.equal(repository.poll.resultMessageId, "pending-result");
        assert.deepEqual(publisher.updated, ["pending-result"]);
        assert.equal(publisher.published.length, 0);
    });

    it("rejects dates outside the persisted decision candidates", async () => {
        const repository = new FakePollClosingRepository(awaitingPoll());

        const result = await selectPollDecision({
            guildId: "guild",
            pollId: "poll-1",
            selectedDate: "2026-07-23",
            userId: "admin",
            now,
        }, dependencies(repository));

        assert.equal(result.outcome, "INVALID_CANDIDATE");
        assert.equal(repository.administrativeDecisionWrites, 0);
    });
});

function dependencies(
    repository: FakePollClosingRepository,
    publisher = new FakePollResultPublisher(),
): PollClosingDependencies {
    return { repository, publisher, leaseMilliseconds: 30_000 };
}

function pollRecord(overrides: Partial<PollClosingRecord> = {}): PollClosingRecord {
    return {
        id: "poll-1",
        guildId: "guild",
        cycleKey: "2026-07-24",
        activeGuildId: "guild",
        status: "OPEN",
        closesAt: new Date("2026-07-20T23:00:00Z"),
        candidateDates: ["2026-07-21", "2026-07-22"],
        pollChannelId: "poll-channel",
        resultChannelId: "result-channel",
        timezone: "America/Sao_Paulo",
        eventHour: 20,
        eventMinute: 0,
        participantIds: ["one", "two", "three"],
        responses: [
            { userId: "one", selectedDates: ["2026-07-21"] },
            { userId: "two", selectedDates: ["2026-07-21"] },
            { userId: "three", selectedDates: ["2026-07-21"] },
        ],
        messageId: "poll-message",
        decisionReason: null,
        decisionCandidateDates: [],
        decisionMaxCount: null,
        selectedDate: null,
        selectedByUserId: null,
        closedAt: null,
        decidedAt: null,
        closingLeaseUntil: null,
        resultMessageId: null,
        resultPublishedAt: null,
        ...overrides,
    };
}

function decidedPoll(overrides: Partial<PollClosingRecord> = {}) {
    return pollRecord({
        activeGuildId: null,
        status: "CLOSED",
        decisionReason: "UNANIMOUS",
        decisionMaxCount: 3,
        selectedDate: "2026-07-21",
        closedAt: now,
        decidedAt: now,
        ...overrides,
    });
}

function awaitingPoll(overrides: Partial<PollClosingRecord> = {}) {
    return pollRecord({
        status: "AWAITING_ADMIN_DECISION",
        decisionReason: "ADMIN_NO_CONSENSUS",
        decisionCandidateDates: ["2026-07-21"],
        decisionMaxCount: 2,
        closedAt: now,
        resultMessageId: "result-1",
        ...overrides,
    });
}

class FakePollClosingRepository implements PollClosingRepository {
    writeOrder: string[] = [];
    snapshotReads = 0;
    claimSucceeds = true;
    administrativeDecisionWrites = 0;

    constructor(public poll: PollClosingRecord) { }

    get writeCount() {
        return this.writeOrder.length;
    }

    async findActive() {
        return structuredClone(this.poll);
    }

    async findById() {
        return structuredClone(this.poll);
    }

    async claimOpen(_pollId: string, claimedAt: Date, leaseUntil: Date) {
        if (!this.claimSucceeds || this.poll.status !== "OPEN") return false;
        this.writeOrder.push("claim");
        this.poll = { ...this.poll, status: "CLOSING", closedAt: claimedAt, closingLeaseUntil: leaseUntil };
        return true;
    }

    async recoverExpiredLease(_pollId: string, claimedAt: Date, leaseUntil: Date) {
        if (this.poll.status !== "CLOSING"
            || !this.poll.closingLeaseUntil
            || this.poll.closingLeaseUntil.getTime() > claimedAt.getTime()) return false;
        this.writeOrder.push("recover");
        this.poll = { ...this.poll, closingLeaseUntil: leaseUntil };
        return true;
    }

    async readSnapshot() {
        this.snapshotReads++;
        return structuredClone(this.poll);
    }

    async persistDecision(_pollId: string, decision: Parameters<PollClosingRepository["persistDecision"]>[1]) {
        this.writeOrder.push("decision");
        this.poll = {
            ...this.poll,
            ...structuredClone(decision),
            activeGuildId: decision.status === "CLOSED" ? null : this.poll.guildId,
            closingLeaseUntil: null,
        };
        return structuredClone(this.poll);
    }

    async markResultPublished(_pollId: string, resultMessageId: string, resultPublishedAt: Date) {
        this.writeOrder.push("published");
        this.poll = { ...this.poll, resultMessageId, resultPublishedAt };
        return structuredClone(this.poll);
    }

    async selectAdministrativeDecision(
        _pollId: string,
        selectedDate: string,
        selectedByUserId: string,
        decidedAt: Date,
    ) {
        if (this.poll.status !== "AWAITING_ADMIN_DECISION") return false;
        this.administrativeDecisionWrites++;
        this.poll = {
            ...this.poll,
            status: "CLOSED",
            activeGuildId: null,
            selectedDate,
            selectedByUserId,
            decidedAt,
        };
        return true;
    }
}

class FakePollResultPublisher implements PollResultPublisher {
    existingMessageId: string | null = null;
    publishError: Error | null = null;
    editError: Error | null = null;
    publishDelay = 0;
    published: PollClosingRecord[] = [];
    updated: string[] = [];

    async editOriginalPoll() {
        if (this.editError) throw this.editError;
    }

    async findExistingResult() {
        return this.existingMessageId;
    }

    async updateResult(_poll: PollClosingRecord, messageId: string) {
        this.updated.push(messageId);
    }

    async publishResult(poll: PollClosingRecord) {
        if (this.publishError) throw this.publishError;
        if (this.publishDelay) await new Promise(resolve => setTimeout(resolve, this.publishDelay));
        this.published.push(structuredClone(poll));
        return "result-1";
    }
}
