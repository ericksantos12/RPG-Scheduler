import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculatePollCycle } from "./poll-cycle.js";

const baseInput = {
    timezone: "America/Sao_Paulo",
    pollSendDay: 5,
    pollCloseDay: 0,
    pollCloseHour: 20,
    pollCloseMinute: 0,
};

describe("calculatePollCycle", () => {
    it("preserves the configured Friday cycle when manually opened on Wednesday", () => {
        const cycle = calculatePollCycle({
            ...baseInput,
            now: new Date("2026-07-15T15:00:00Z"), // Wednesday 12:00 in Sao Paulo
        });

        assert.equal(cycle.closesAt.toISOString(), "2026-07-19T23:00:00.000Z");
        assert.deepEqual(cycle.candidateDates, [
            "2026-07-20",
            "2026-07-21",
            "2026-07-22",
            "2026-07-23",
            "2026-07-24",
        ]);
        assert.equal(cycle.cycleKey, "2026-07-24");
    });

    it("uses today's closing time when it is still in the future", () => {
        const cycle = calculatePollCycle({
            ...baseInput,
            now: new Date("2026-07-19T20:00:00Z"), // Sunday 17:00 in Sao Paulo
        });

        assert.equal(cycle.closesAt.toISOString(), "2026-07-19T23:00:00.000Z");
        assert.deepEqual(cycle.candidateDates, [
            "2026-07-20",
            "2026-07-21",
            "2026-07-22",
            "2026-07-23",
            "2026-07-24",
        ]);
        assert.equal(cycle.cycleKey, "2026-07-24");
    });

    it("uses next week when now equals or passes the closing time", () => {
        for (const now of ["2026-07-19T23:00:00Z", "2026-07-20T00:00:00Z"]) {
            const cycle = calculatePollCycle({ ...baseInput, now: new Date(now) });
            assert.equal(cycle.closesAt.toISOString(), "2026-07-26T23:00:00.000Z");
        }
    });

    it("generates candidates from Sunday through Wednesday", () => {
        const cycle = calculatePollCycle({
            ...baseInput,
            now: new Date("2026-07-17T12:00:00Z"),
            pollCloseDay: 6,
            pollSendDay: 3,
        });

        assert.deepEqual(cycle.candidateDates, [
            "2026-07-19",
            "2026-07-20",
            "2026-07-21",
            "2026-07-22",
        ]);
    });

    it("supports every opening and closing weekday with one to seven ordered dates", () => {
        for (let pollCloseDay = 0; pollCloseDay <= 6; pollCloseDay++) {
            for (let pollSendDay = 0; pollSendDay <= 6; pollSendDay++) {
                const cycle = calculatePollCycle({
                    ...baseInput,
                    now: new Date("2026-07-15T12:00:00Z"),
                    pollCloseDay,
                    pollSendDay,
                });
                const expectedLength = (pollSendDay - pollCloseDay + 7) % 7 || 7;

                assert.equal(cycle.candidateDates.length, expectedLength);
                assert.equal(new Set(cycle.candidateDates).size, expectedLength);
                assert.deepEqual(cycle.candidateDates, [...cycle.candidateDates].sort());
                assert.equal(cycle.cycleKey, cycle.candidateDates.at(-1));
            }
        }
    });

    it("uses the requested timezone instead of the machine timezone", () => {
        const cycle = calculatePollCycle({
            ...baseInput,
            now: new Date("2026-07-20T01:00:00Z"), // Sunday 22:00 in Sao Paulo
            pollCloseDay: 1,
            pollCloseHour: 20,
        });

        assert.equal(cycle.closesAt.toISOString(), "2026-07-20T23:00:00.000Z");
    });

    it("preserves the requested local time across a daylight-saving offset change", () => {
        const cycle = calculatePollCycle({
            now: new Date("2026-03-07T12:00:00Z"),
            timezone: "America/New_York",
            pollSendDay: 1,
            pollCloseDay: 0,
            pollCloseHour: 9,
            pollCloseMinute: 30,
        });

        assert.equal(cycle.closesAt.toISOString(), "2026-03-08T13:30:00.000Z");
        assert.deepEqual(cycle.candidateDates, ["2026-03-09"]);
    });

    it("keeps the cycle key stable for instants in the same cycle", () => {
        const morning = calculatePollCycle({ ...baseInput, now: new Date("2026-07-16T10:00:00Z") });
        const evening = calculatePollCycle({ ...baseInput, now: new Date("2026-07-16T22:00:00Z") });

        assert.equal(morning.cycleKey, evening.cycleKey);
    });
});
