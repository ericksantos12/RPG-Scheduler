import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    processPollSchedulerTick,
    startPollScheduler,
    type PollSchedulerGuild,
    type PollSchedulerPoll,
    type PollSchedulerRepository,
} from "./poll-scheduler.js";

const now = new Date("2026-07-18T12:00:00Z");

describe("processPollSchedulerTick", () => {
    it("processes closings before recovering expired publications and evaluating every guild", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.pollsToProcess = [poll({ id: "closing" })];
        repository.expiredPublications = [poll({ id: "expired-publication", status: "PUBLICATION_FAILED" })];
        repository.guilds = [guild("guild-one"), guild("guild-two")];
        const calls: string[] = [];

        await processPollSchedulerTick({ now }, dependencies(repository, {
            processPoll: async value => { calls.push(`close:${value.id}`); },
            recoverExpiredPublication: async value => {
                calls.push(`recover:${value.id}`);
                return "EXPIRED";
            },
            openPoll: async guildId => { calls.push(`open:${guildId}`); },
        }));

        assert.deepEqual(calls, [
            "close:closing",
            "recover:expired-publication",
            "open:guild-one",
            "open:guild-two",
        ]);
        assert.equal(repository.queriedAt, now);
    });

    it("isolates poll recovery and guild opening failures", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.pollsToProcess = [poll({ id: "broken-close" }), poll({ id: "healthy-close" })];
        repository.expiredPublications = [poll({ id: "broken-recovery" }), poll({ id: "healthy-recovery" })];
        repository.guilds = [guild("broken-guild"), guild("healthy-guild")];
        const processed: string[] = [];
        const errors: string[] = [];

        await processPollSchedulerTick({ now }, dependencies(repository, {
            processPoll: async value => {
                if (value.id === "broken-close") throw new Error("close failure");
                processed.push(value.id);
            },
            recoverExpiredPublication: async value => {
                if (value.id === "broken-recovery") throw new Error("recovery failure");
                processed.push(value.id);
                return "EXPIRED";
            },
            openPoll: async guildId => {
                if (guildId === "broken-guild") throw new Error("opening failure");
                processed.push(guildId);
            },
            reportError: (item, error) => { errors.push(`${item.id}:${(error as Error).message}`); },
        }));

        assert.deepEqual(processed, ["healthy-close", "healthy-recovery", "healthy-guild"]);
        assert.deepEqual(errors, [
            "broken-close:close failure",
            "broken-recovery:recovery failure",
            "broken-guild:opening failure",
        ]);
    });

    it("opens a due cycle with the explicit scheduled cycle and supports catch-up", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [guild("guild")];
        let opened: Parameters<ReturnType<typeof dependencies>["openPoll"]>[1] | undefined;

        await processPollSchedulerTick({ now }, dependencies(repository, {
            openPoll: async (_guildId, cycle) => { opened = cycle; },
        }));

        assert.equal(opened?.cycleKey, "2026-07-24");
        assert.equal(opened?.scheduledOpenAt.toISOString(), "2026-07-17T21:00:00.000Z");
        assert.equal(opened?.closesAt.toISOString(), "2026-07-19T23:00:00.000Z");
    });

    it("does not open before scheduledOpenAt or at/after closesAt", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [guild("guild")];
        const opened: string[] = [];

        await processPollSchedulerTick({ now: new Date("2026-07-17T20:59:59.999Z") }, dependencies(repository, {
            openPoll: async guildId => { opened.push(guildId); },
        }));
        await processPollSchedulerTick({ now: new Date("2026-07-19T23:00:00.000Z") }, dependencies(repository, {
            openPoll: async guildId => { opened.push(guildId); },
        }));

        assert.deepEqual(opened, []);
    });

    it("re-reads changed configuration on every tick", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [guild("guild")];
        const cycleKeys: string[] = [];
        const deps = dependencies(repository, {
            openPoll: async (_guildId, cycle) => { cycleKeys.push(cycle.cycleKey); },
        });

        await processPollSchedulerTick({ now }, deps);
        repository.guilds = [guild("guild", { pollSendDay: 4 })];
        await processPollSchedulerTick({ now }, deps);

        assert.deepEqual(cycleKeys, ["2026-07-24", "2026-07-23"]);
        assert.equal(repository.guildQueryCount, 2);
    });

    it("retries a corrected configuration while the same cycle remains due", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [{
            guildId: "guild",
            configuration: { ...guild("guild").configuration, pollSendMinute: null },
        }];
        const opened: string[] = [];
        const deps = dependencies(repository, {
            openPoll: async guildId => { opened.push(guildId); },
        });

        await processPollSchedulerTick({ now }, deps);
        repository.guilds = [guild("guild")];
        await processPollSchedulerTick({ now: new Date(now.getTime() + 60_000) }, deps);

        assert.deepEqual(opened, ["guild"]);
    });

    it("does not write for incomplete or invalid configuration", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [
            { guildId: "incomplete", configuration: { ...guild("guild").configuration, pollSendHour: null } },
            guild("invalid", { pollSendHour: 24 }),
        ];
        const opened: string[] = [];
        const errors: string[] = [];

        await processPollSchedulerTick({ now }, dependencies(repository, {
            openPoll: async guildId => { opened.push(guildId); },
            reportError: item => { errors.push(item.id); },
        }));

        assert.deepEqual(opened, []);
        assert.deepEqual(errors, ["incomplete", "invalid"]);
        assert.equal(repository.writeCount, 0);
    });

    it("treats any existing poll for the cycle as authoritative, including a manually closed poll", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [guild("guild")];
        repository.byCycle = poll({ status: "CLOSED", activeGuildId: null, scheduledOpenAt: null });
        let openings = 0;

        await processPollSchedulerTick({ now }, dependencies(repository, {
            openPoll: async () => { openings++; },
        }));

        assert.equal(openings, 0);
    });

    it("blocks a due cycle while another manual poll is active", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [guild("guild")];
        repository.active = poll({ cycleKey: "2026-07-31", scheduledOpenAt: null, status: "OPEN" });
        let openings = 0;

        await processPollSchedulerTick({ now }, dependencies(repository, {
            openPoll: async () => { openings++; },
        }));

        assert.equal(openings, 0);
    });

    it("reconciles an existing failed publication during a due window through shared opening", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [guild("guild")];
        repository.byCycle = poll({ status: "PUBLICATION_FAILED" });
        let openings = 0;

        await processPollSchedulerTick({ now }, dependencies(repository, {
            openPoll: async () => { openings++; },
        }));

        assert.equal(openings, 1);
    });

    it("closes a publication recovered after its deadline before evaluating openings", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.expiredPublications = [poll({ id: "recovered", status: "PUBLISHING" })];
        const calls: string[] = [];

        await processPollSchedulerTick({ now }, dependencies(repository, {
            recoverExpiredPublication: async () => {
                calls.push("recover");
                return "OPEN";
            },
            processPoll: async value => { calls.push(`close:${value.id}`); },
        }));

        assert.deepEqual(calls, ["recover", "close:recovered"]);
    });

    it("publishes one safe blocked notice per cycle and reconciles a failed send before retrying", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [guild("guild")];
        repository.active = poll({
            id: "prior-poll",
            cycleKey: "2026-07-17",
            status: "AWAITING_ADMIN_DECISION",
            resultMessageId: "result-message",
        });
        const published: Array<{ marker: string; cycleKey: string; resultMessageId: string | null }> = [];
        const deps = dependencies(repository, {
            publishBlockedNotice: async (priorPoll, cycleKey, marker) => {
                published.push({ marker, cycleKey, resultMessageId: priorPoll.resultMessageId });
                return "notice-message";
            },
        });

        await processPollSchedulerTick({ now }, deps);
        await processPollSchedulerTick({ now: new Date(now.getTime() + 60_000) }, deps);

        assert.deepEqual(published, [{
            marker: "poll/blocked/prior-poll/2026-07-24",
            cycleKey: "2026-07-24",
            resultMessageId: "result-message",
        }]);
        assert.equal(repository.active.blockedCycleKey, "2026-07-24");
        assert.equal(repository.active.blockedNoticeMessageId, "notice-message");
        assert.equal(repository.active.blockedNoticeAt?.toISOString(), now.toISOString());
    });

    it("reconciles a marker left by a failed blocked-notice persistence before sending again", async () => {
        const repository = new FakePollSchedulerRepository();
        repository.guilds = [guild("guild")];
        repository.active = poll({
            id: "prior-poll",
            cycleKey: "2026-07-17",
            status: "AWAITING_ADMIN_DECISION",
            blockedCycleKey: "2026-07-24",
            updatedAt: new Date(now.getTime() - 60_000),
        });
        let publishes = 0;

        await processPollSchedulerTick({ now }, dependencies(repository, {
            findBlockedNotice: async () => "recovered-notice",
            publishBlockedNotice: async () => {
                publishes++;
                return "duplicate";
            },
        }));

        assert.equal(publishes, 0);
        assert.equal(repository.active.blockedNoticeMessageId, "recovered-notice");
    });
});

describe("startPollScheduler", () => {
    it("runs immediately, uses an interval no longer than 60 seconds, and prevents overlapping ticks", async () => {
        let intervalCallback: (() => void) | undefined;
        let intervalDelay = 0;
        let releaseTick!: () => void;
        let tickCount = 0;
        const firstTick = new Promise<void>(resolve => { releaseTick = resolve; });

        const stop = startPollScheduler({
            runTick: async () => {
                tickCount++;
                if (tickCount === 1) await firstTick;
            },
            setInterval: (callback, delay) => {
                intervalCallback = callback;
                intervalDelay = delay;
                return 1;
            },
            clearInterval: () => undefined,
        });

        await Promise.resolve();
        assert.equal(tickCount, 1);
        assert.ok(intervalDelay <= 60_000);
        intervalCallback!();
        await Promise.resolve();
        assert.equal(tickCount, 1);

        releaseTick();
        await new Promise(resolve => setTimeout(resolve, 0));
        intervalCallback!();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(tickCount, 2);
        stop();
    });
});

function guild(guildId: string, overrides: Record<string, unknown> = {}): PollSchedulerGuild {
    return {
        guildId,
        configuration: {
            timezone: "America/Sao_Paulo",
            pollSendDay: 5,
            pollSendHour: 18,
            pollSendMinute: 0,
            pollCloseDay: 0,
            pollCloseHour: 20,
            pollCloseMinute: 0,
            ...overrides,
        },
    };
}

function poll(overrides: Partial<PollSchedulerPoll> = {}): PollSchedulerPoll {
    return {
        id: "poll",
        guildId: "guild",
        cycleKey: "2026-07-24",
        status: "OPEN",
        activeGuildId: "guild",
        closesAt: new Date("2026-07-19T23:00:00Z"),
        scheduledOpenAt: new Date("2026-07-17T21:00:00Z"),
        resultChannelId: "result-channel",
        resultMessageId: null,
        blockedCycleKey: null,
        blockedNoticeMessageId: null,
        blockedNoticeAt: null,
        updatedAt: new Date("2026-07-18T11:00:00Z"),
        ...overrides,
    };
}

function dependencies(
    repository: FakePollSchedulerRepository,
    overrides: Partial<Parameters<typeof processPollSchedulerTick>[1]> = {},
) {
    return {
        repository,
        processPoll: async () => undefined,
        recoverExpiredPublication: async () => "EXPIRED" as const,
        openPoll: async () => undefined,
        findBlockedNotice: async () => null,
        publishBlockedNotice: async () => "notice-message",
        ...overrides,
    };
}

class FakePollSchedulerRepository implements PollSchedulerRepository {
    pollsToProcess: PollSchedulerPoll[] = [];
    expiredPublications: PollSchedulerPoll[] = [];
    guilds: PollSchedulerGuild[] = [];
    byCycle: PollSchedulerPoll | null = null;
    active: PollSchedulerPoll | null = null;
    queriedAt: Date | null = null;
    guildQueryCount = 0;
    writeCount = 0;

    async findPollsToProcess(value: Date) {
        this.queriedAt = value;
        return structuredClone(this.pollsToProcess);
    }

    async findExpiredPublications() {
        return structuredClone(this.expiredPublications);
    }

    async findGuildSchedules() {
        this.guildQueryCount++;
        return structuredClone(this.guilds);
    }

    async findPollByCycle(_guildId: string, cycleKey: string) {
        return this.byCycle?.cycleKey === cycleKey ? structuredClone(this.byCycle) : null;
    }

    async findActivePoll() {
        return this.active ? structuredClone(this.active) : null;
    }

    async findPollById() {
        return this.active ? structuredClone(this.active) : null;
    }

    async claimBlockedNotice(_pollId: string, cycleKey: string, expectedUpdatedAt: Date, claimedAt: Date) {
        if (!this.active || this.active.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return false;
        this.writeCount++;
        this.active = {
            ...this.active,
            blockedCycleKey: cycleKey,
            blockedNoticeMessageId: null,
            blockedNoticeAt: null,
            updatedAt: claimedAt,
        };
        return true;
    }

    async markBlockedNoticePublished(_pollId: string, cycleKey: string, messageId: string, publishedAt: Date) {
        if (!this.active || this.active.blockedCycleKey !== cycleKey) return;
        this.writeCount++;
        this.active = {
            ...this.active,
            blockedNoticeMessageId: messageId,
            blockedNoticeAt: this.active.blockedNoticeAt ?? publishedAt,
            updatedAt: publishedAt,
        };
    }
}
