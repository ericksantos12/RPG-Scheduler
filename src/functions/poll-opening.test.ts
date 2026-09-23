import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    openPoll,
    PollOpeningError,
    recoverExpiredPollPublication,
    type PollOpeningDependencies,
    type PollOpeningGateway,
    type PollOpeningRecord,
    type PollOpeningRepository,
    type PollOpeningSetup,
} from "./poll-opening.js";
import type { ScheduledPollCycle } from "./poll-schedule.js";

const now = new Date("2026-07-19T20:00:00Z");

describe("openPoll", () => {
    it("rejects incomplete configuration without writing", async () => {
        const repository = new FakePollRepository({ ...completeSetup(), configuration: null });

        await assert.rejects(
            () => openPoll({ guildId: "guild", now }, dependencies(repository)),
            (error: unknown) => error instanceof PollOpeningError && error.code === "INCOMPLETE_CONFIGURATION",
        );
        assert.equal(repository.createCalls, 0);
    });

    it("rejects invalid Discord resources without writing", async () => {
        const repository = new FakePollRepository(completeSetup());
        const gateway = new FakePollGateway();
        gateway.validationError = new PollOpeningError("INVALID_CHANNELS");

        await assert.rejects(
            () => openPoll({ guildId: "guild", now }, dependencies(repository, gateway)),
            (error: unknown) => error instanceof PollOpeningError && error.code === "INVALID_CHANNELS",
        );
        assert.equal(repository.createCalls, 0);
    });

    it("rejects an invalid roster without writing", async () => {
        const repository = new FakePollRepository(completeSetup());
        const gateway = new FakePollGateway();
        gateway.validationError = new PollOpeningError("INVALID_ROSTER");

        await assert.rejects(
            () => openPoll({ guildId: "guild", now }, dependencies(repository, gateway)),
            (error: unknown) => error instanceof PollOpeningError && error.code === "INVALID_ROSTER",
        );
        assert.equal(repository.createCalls, 0);
    });

    it("publishes an immutable configuration and participant snapshot", async () => {
        const setup = completeSetup();
        const repository = new FakePollRepository(setup);
        const gateway = new FakePollGateway();

        const result = await openPoll({ guildId: "guild", now }, dependencies(repository, gateway));
        setup.configuration!.pollChannelId = "changed-channel";
        setup.roster.splice(0, setup.roster.length, "outsider");

        assert.equal(result.status, "OPEN");
        assert.equal(gateway.published[0]?.pollChannelId, "11111111111111111");
        assert.deepEqual(gateway.published[0]?.participantIds, ["member-1", "member-2"]);
        assert.deepEqual(gateway.published[0]?.allowedMentionUserIds, ["member-1", "member-2"]);
        assert.equal(gateway.published[0]?.scheduledOpenAt, null);
    });

    it("uses the same snapshot for manual and automatic opening except for scheduledOpenAt", async () => {
        const manualRepository = new FakePollRepository(completeSetup());
        const automaticRepository = new FakePollRepository(completeSetup());
        const automaticCycle: ScheduledPollCycle = {
            scheduledOpenAt: new Date("2026-07-17T21:00:00.000Z"),
            closesAt: new Date("2026-07-19T23:00:00.000Z"),
            candidateDates: ["2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23", "2026-07-24"],
            cycleKey: "2026-07-24",
        };

        await openPoll({ guildId: "guild", now }, dependencies(manualRepository));
        await openPoll({ guildId: "guild", now, cycle: automaticCycle }, dependencies(automaticRepository));

        const manual = manualRepository.createdSnapshot!;
        const automatic = automaticRepository.createdSnapshot!;
        assert.deepEqual(
            { ...automatic, scheduledOpenAt: null },
            manual,
        );
        assert.equal(automatic.scheduledOpenAt?.toISOString(), "2026-07-17T21:00:00.000Z");
    });

    it("publishes a persisted winner instead of replacing it with the explicit cycle", async () => {
        const repository = new FakePollRepository(completeSetup());
        repository.createWinner = pollRecord({
            scheduledOpenAt: new Date("2026-07-10T21:00:00.000Z"),
            closesAt: new Date("2026-07-12T23:00:00.000Z"),
            candidateDates: ["2026-07-13"],
            cycleKey: "2026-07-13",
        });
        const gateway = new FakePollGateway();
        const explicitCycle: ScheduledPollCycle = {
            scheduledOpenAt: new Date("2026-07-17T21:00:00.000Z"),
            closesAt: new Date("2026-07-19T23:00:00.000Z"),
            candidateDates: ["2026-07-20"],
            cycleKey: "2026-07-20",
        };

        await openPoll({ guildId: "guild", now, cycle: explicitCycle }, dependencies(repository, gateway));

        assert.equal(gateway.published[0]?.cycleKey, "2026-07-13");
        assert.equal(gateway.published[0]?.scheduledOpenAt?.toISOString(), "2026-07-10T21:00:00.000Z");
    });

    it("returns an existing open poll without publishing", async () => {
        const repository = new FakePollRepository(completeSetup());
        repository.active = pollRecord({ status: "OPEN", messageId: "message" });
        const gateway = new FakePollGateway();

        const result = await openPoll({ guildId: "guild", now }, dependencies(repository, gateway));

        assert.equal(result.messageId, "message");
        assert.equal(repository.createCalls, 0);
        assert.equal(gateway.published.length, 0);
    });

    it("does not republish polls that are closing or awaiting a decision", async () => {
        for (const status of ["CLOSING", "AWAITING_ADMIN_DECISION"] as const) {
            const repository = new FakePollRepository(completeSetup());
            repository.active = pollRecord({ status });
            const gateway = new FakePollGateway();

            const result = await openPoll({ guildId: "guild", now }, dependencies(repository, gateway));

            assert.equal(result.status, status);
            assert.equal(gateway.published.length, 0);
        }
    });

    it("creates one poll and one message for concurrent openings", async () => {
        const repository = new FakePollRepository(completeSetup());
        const gateway = new FakePollGateway();
        gateway.publishDelay = 10;

        const [first, second] = await Promise.all([
            openPoll({ guildId: "guild", now }, dependencies(repository, gateway)),
            openPoll({ guildId: "guild", now }, dependencies(repository, gateway)),
        ]);

        assert.equal(first.id, second.id);
        assert.equal(repository.createCalls, 1);
        assert.equal(gateway.published.length, 1);
    });

    it("creates one poll and one message for concurrent automatic openings", async () => {
        const repository = new FakePollRepository(completeSetup());
        const gateway = new FakePollGateway();
        gateway.publishDelay = 10;
        const cycle: ScheduledPollCycle = {
            scheduledOpenAt: new Date("2026-07-17T21:00:00Z"),
            closesAt: new Date("2026-07-19T23:00:00Z"),
            candidateDates: ["2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23", "2026-07-24"],
            cycleKey: "2026-07-24",
        };

        const [first, second] = await Promise.all([
            openPoll({ guildId: "guild", now, cycle }, dependencies(repository, gateway)),
            openPoll({ guildId: "guild", now, cycle }, dependencies(repository, gateway)),
        ]);

        assert.equal(first.id, second.id);
        assert.equal(repository.createCalls, 1);
        assert.equal(gateway.published.length, 1);
        assert.equal(first.scheduledOpenAt?.toISOString(), cycle.scheduledOpenAt.toISOString());
    });

    it("marks a poll as publication failed when sending fails", async () => {
        const repository = new FakePollRepository(completeSetup());
        const gateway = new FakePollGateway();
        gateway.publishError = new Error("Discord unavailable");

        await assert.rejects(
            () => openPoll({ guildId: "guild", now }, dependencies(repository, gateway)),
            (error: unknown) => error instanceof PollOpeningError && error.code === "PUBLICATION_FAILED",
        );
        assert.equal(repository.active?.status, "PUBLICATION_FAILED");
    });

    it("marks a poll as publication failed when reconciliation fails", async () => {
        const repository = new FakePollRepository(completeSetup());
        const gateway = new FakePollGateway();
        gateway.reconciliationError = new Error("Discord unavailable");

        await assert.rejects(
            () => openPoll({ guildId: "guild", now }, dependencies(repository, gateway)),
            (error: unknown) => error instanceof PollOpeningError && error.code === "PUBLICATION_FAILED",
        );
        assert.equal(repository.active?.status, "PUBLICATION_FAILED");
    });

    it("does not duplicate a fresh publication owned by another process", async () => {
        const repository = new FakePollRepository(completeSetup());
        repository.active = pollRecord({ status: "PUBLISHING", updatedAt: now });
        const gateway = new FakePollGateway();

        const result = await openPoll({ guildId: "guild", now }, dependencies(repository, gateway));

        assert.equal(result.status, "PUBLISHING");
        assert.equal(gateway.published.length, 0);
    });

    it("reconciles an existing message before attempting another send", async () => {
        const repository = new FakePollRepository(completeSetup());
        repository.active = pollRecord({ status: "PUBLICATION_FAILED" });
        const gateway = new FakePollGateway();
        gateway.existingMessageId = "recovered-message";

        const result = await openPoll({ guildId: "guild", now }, dependencies(repository, gateway));

        assert.equal(result.status, "OPEN");
        assert.equal(result.messageId, "recovered-message");
        assert.equal(gateway.published.length, 0);
    });

    it("retries publication using the existing failed poll", async () => {
        const repository = new FakePollRepository(completeSetup());
        repository.active = pollRecord({ status: "PUBLICATION_FAILED" });
        const gateway = new FakePollGateway();

        const result = await openPoll({ guildId: "guild", now }, dependencies(repository, gateway));

        assert.equal(result.id, "poll-1");
        assert.equal(result.status, "OPEN");
        assert.equal(repository.createCalls, 0);
        assert.equal(gateway.published.length, 1);
    });
});

describe("recoverExpiredPollPublication", () => {
    it("reconciles a recent Discord message and promotes the poll without republishing", async () => {
        const repository = new FakePollRepository(completeSetup());
        repository.active = pollRecord({ status: "PUBLICATION_FAILED" });
        const gateway = new FakePollGateway();
        gateway.existingMessageId = "recovered-message";

        const result = await recoverExpiredPollPublication(repository.active, now, dependencies(repository, gateway));

        assert.equal(result.status, "OPEN");
        assert.equal(result.messageId, "recovered-message");
        assert.equal(gateway.published.length, 0);
    });

    it("marks an unrecoverable publication expired exactly once and never publishes", async () => {
        const repository = new FakePollRepository(completeSetup());
        repository.active = pollRecord({ status: "PUBLISHING" });
        const gateway = new FakePollGateway();

        const first = await recoverExpiredPollPublication(repository.active, now, dependencies(repository, gateway));
        const second = await recoverExpiredPollPublication(first, new Date(now.getTime() + 60_000), dependencies(repository, gateway));

        assert.equal(first.status, "EXPIRED");
        assert.equal(first.expiredAt?.toISOString(), now.toISOString());
        assert.equal(second.expiredAt?.toISOString(), now.toISOString());
        assert.equal(second.activeGuildId, null);
        assert.equal(repository.expireCalls, 1);
        assert.equal(gateway.published.length, 0);
    });
});

function completeSetup(): PollOpeningSetup {
    return {
        configuration: {
            pollChannelId: "11111111111111111",
            resultChannelId: "22222222222222222",
            eventVoiceChannelId: "33333333333333333",
            pollSendDay: 5,
            pollSendHour: 18,
            pollSendMinute: 0,
            pollCloseDay: 0,
            pollCloseHour: 20,
            pollCloseMinute: 0,
            eventHour: 20,
            eventMinute: 0,
            eventDurationMinutes: 240,
            timezone: "America/Sao_Paulo",
        },
        roster: ["member-1", "member-2"],
    };
}

function pollRecord(overrides: Partial<PollOpeningRecord> = {}): PollOpeningRecord {
    return {
        id: "poll-1",
        guildId: "guild",
        status: "PUBLISHING",
        cycleKey: "2026-07-24",
        closesAt: new Date("2026-07-19T23:00:00Z"),
        candidateDates: ["2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23", "2026-07-24"],
        pollChannelId: "11111111111111111",
        resultChannelId: "22222222222222222",
        eventVoiceChannelId: "33333333333333333",
        timezone: "America/Sao_Paulo",
        pollSendDay: 5,
        pollCloseDay: 0,
        pollCloseHour: 20,
        pollCloseMinute: 0,
        eventHour: 20,
        eventMinute: 0,
        eventDurationMinutes: 240,
        participantIds: ["member-1", "member-2"],
        allowedMentionUserIds: ["member-1", "member-2"],
        messageId: null,
        sentAt: null,
        scheduledOpenAt: null,
        activeGuildId: "guild",
        expiredAt: null,
        updatedAt: new Date("2026-07-19T19:59:00Z"),
        ...overrides,
    };
}

function dependencies(repository: FakePollRepository, gateway = new FakePollGateway()): PollOpeningDependencies {
    return { repository, gateway };
}

class FakePollRepository implements PollOpeningRepository {
    active: PollOpeningRecord | null = null;
    createWinner: PollOpeningRecord | null = null;
    createdSnapshot: Parameters<PollOpeningRepository["createOrFind"]>[0] | null = null;
    createCalls = 0;
    expireCalls = 0;

    constructor(private readonly setup: PollOpeningSetup) { }

    async findActive() {
        return this.active ? structuredClone(this.active) : null;
    }

    async loadSetup() {
        return this.setup;
    }

    async createOrFind(snapshot: Omit<PollOpeningRecord, "id" | "status" | "messageId" | "sentAt" | "updatedAt">) {
        this.createdSnapshot = structuredClone(snapshot);
        if (this.createWinner) {
            this.active = structuredClone(this.createWinner);
            return { poll: structuredClone(this.active), created: false };
        }
        if (this.active) return { poll: structuredClone(this.active), created: false };
        this.createCalls++;
        this.active = pollRecord({ ...structuredClone(snapshot), status: "PUBLISHING" });
        return { poll: structuredClone(this.active), created: true };
    }

    async findById() {
        return this.active ? structuredClone(this.active) : null;
    }

    async markOpen(_pollId: string, messageId: string, sentAt: Date) {
        assert.ok(this.active);
        this.active = { ...this.active, status: "OPEN", messageId, sentAt };
        return structuredClone(this.active);
    }

    async markPublicationFailed() {
        assert.ok(this.active);
        this.active = { ...this.active, status: "PUBLICATION_FAILED" };
    }

    async claimPublication(_pollId: string, expectedUpdatedAt: Date, claimedAt: Date) {
        if (!this.active || this.active.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return false;
        this.active = { ...this.active, status: "PUBLISHING", updatedAt: claimedAt };
        return true;
    }

    async markExpired(_pollId: string, expiredAt: Date) {
        assert.ok(this.active);
        if (this.active.status === "EXPIRED") return structuredClone(this.active);
        this.expireCalls++;
        this.active = { ...this.active, status: "EXPIRED", activeGuildId: null, expiredAt };
        return structuredClone(this.active);
    }
}

class FakePollGateway implements PollOpeningGateway {
    validationError: Error | null = null;
    publishError: Error | null = null;
    reconciliationError: Error | null = null;
    existingMessageId: string | null = null;
    publishDelay = 0;
    published: PollOpeningRecord[] = [];

    async validate() {
        if (this.validationError) throw this.validationError;
    }

    async findExistingMessage() {
        if (this.reconciliationError) throw this.reconciliationError;
        return this.existingMessageId;
    }

    async publish(poll: PollOpeningRecord) {
        if (this.publishDelay) await new Promise(resolve => setTimeout(resolve, this.publishDelay));
        if (this.publishError) throw this.publishError;
        this.published.push(structuredClone(poll));
        return `message-${this.published.length}`;
    }
}
