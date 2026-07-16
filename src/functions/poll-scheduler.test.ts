import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { processPollSchedulerTick, startPollScheduler, type PollSchedulerRepository } from "./poll-scheduler.js";

const now = new Date("2026-07-20T23:00:00Z");

describe("processPollSchedulerTick", () => {
    it("processes due open polls, expired leases, and unpublished persisted decisions", async () => {
        const repository = new FakePollSchedulerRepository([
            { id: "due-open", guildId: "guild-one" },
            { id: "expired-closing", guildId: "guild-two" },
            { id: "missing-result", guildId: "guild-three" },
        ]);
        const processed: string[] = [];

        await processPollSchedulerTick({ now }, {
            repository,
            processPoll: async poll => { processed.push(poll.id); },
        });

        assert.deepEqual(processed, ["due-open", "expired-closing", "missing-result"]);
        assert.equal(repository.queriedAt, now);
    });

    it("isolates a poll failure and continues processing the remaining polls", async () => {
        const repository = new FakePollSchedulerRepository([
            { id: "broken", guildId: "guild-one" },
            { id: "healthy", guildId: "guild-two" },
        ]);
        const processed: string[] = [];
        const errors: string[] = [];

        await processPollSchedulerTick({ now }, {
            repository,
            processPoll: async poll => {
                if (poll.id === "broken") throw new Error("failure");
                processed.push(poll.id);
            },
            reportError: poll => { errors.push(poll.id); },
        });

        assert.deepEqual(processed, ["healthy"]);
        assert.deepEqual(errors, ["broken"]);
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

class FakePollSchedulerRepository implements PollSchedulerRepository {
    queriedAt: Date | null = null;

    constructor(private readonly polls: Array<{ id: string; guildId: string }>) { }

    async findPollsToProcess(value: Date) {
        this.queriedAt = value;
        return this.polls;
    }
}
