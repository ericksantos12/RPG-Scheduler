import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculatePollSchedule } from "./poll-schedule.js";

const fridayToSunday = {
    timezone: "America/Sao_Paulo",
    pollSendDay: 5,
    pollSendHour: 18,
    pollSendMinute: 0,
    pollCloseDay: 0,
    pollCloseHour: 20,
    pollCloseMinute: 0,
};

describe("calculatePollSchedule", () => {
    it("waits for the next opening before its inclusive boundary", () => {
        const result = calculatePollSchedule({
            ...fridayToSunday,
            now: new Date("2026-07-17T20:59:59.999Z"),
        });

        assert.equal(result.state, "WAITING");
        assert.equal(result.scheduledOpenAt.toISOString(), "2026-07-17T21:00:00.000Z");
        assert.equal(result.closesAt.toISOString(), "2026-07-19T23:00:00.000Z");
        assert.deepEqual(result.candidateDates, [
            "2026-07-20",
            "2026-07-21",
            "2026-07-22",
            "2026-07-23",
            "2026-07-24",
        ]);
        assert.equal(result.cycleKey, "2026-07-24");
    });

    it("is due exactly at the inclusive opening boundary", () => {
        const result = calculatePollSchedule({
            ...fridayToSunday,
            now: new Date("2026-07-17T21:00:00.000Z"),
        });

        assert.equal(result.state, "DUE");
        assert.equal(result.scheduledOpenAt.toISOString(), "2026-07-17T21:00:00.000Z");
    });

    it("allows catch-up after opening and before closing", () => {
        const result = calculatePollSchedule({
            ...fridayToSunday,
            now: new Date("2026-07-18T15:00:00.000Z"),
        });

        assert.equal(result.state, "DUE");
        assert.equal(result.closesAt.toISOString(), "2026-07-19T23:00:00.000Z");
    });

    it("expires at the exclusive close boundary and advances without opening early", () => {
        const result = calculatePollSchedule({
            ...fridayToSunday,
            now: new Date("2026-07-19T23:00:00.000Z"),
        });

        assert.equal(result.state, "WAITING");
        assert.equal(result.scheduledOpenAt.toISOString(), "2026-07-24T21:00:00.000Z");
        assert.equal(result.cycleKey, "2026-07-31");
        assert.equal(result.expiredCycle.scheduledOpenAt.toISOString(), "2026-07-17T21:00:00.000Z");
        assert.equal(result.expiredCycle.closesAt.toISOString(), "2026-07-19T23:00:00.000Z");
        assert.equal(result.expiredCycle.cycleKey, "2026-07-24");
    });

    it("advances to the same next waiting cycle after closing", () => {
        const result = calculatePollSchedule({
            ...fridayToSunday,
            now: new Date("2026-07-20T15:00:00.000Z"),
        });

        assert.equal(result.state, "WAITING");
        assert.equal(result.scheduledOpenAt.toISOString(), "2026-07-24T21:00:00.000Z");
        assert.equal(result.expiredCycle.cycleKey, "2026-07-24");
    });

    it("preserves configured local parts across a daylight-saving offset transition", () => {
        const beforeTransition = calculatePollSchedule({
            now: new Date("2026-03-02T12:00:00.000Z"),
            timezone: "America/New_York",
            pollSendDay: 1,
            pollSendHour: 9,
            pollSendMinute: 15,
            pollCloseDay: 0,
            pollCloseHour: 9,
            pollCloseMinute: 30,
        });
        const afterTransition = calculatePollSchedule({
            now: new Date("2026-03-09T12:00:00.000Z"),
            timezone: "America/New_York",
            pollSendDay: 1,
            pollSendHour: 9,
            pollSendMinute: 15,
            pollCloseDay: 0,
            pollCloseHour: 9,
            pollCloseMinute: 30,
        });

        assert.equal(beforeTransition.scheduledOpenAt.toISOString(), "2026-03-02T14:15:00.000Z");
        assert.equal(beforeTransition.closesAt.toISOString(), "2026-03-08T13:30:00.000Z");
        assert.equal(afterTransition.scheduledOpenAt.toISOString(), "2026-03-09T13:15:00.000Z");
        assert.equal(afterTransition.closesAt.toISOString(), "2026-03-15T13:30:00.000Z");
    });

    it("does not depend on the machine timezone", () => {
        const originalTimezone = process.env.TZ;
        try {
            process.env.TZ = "Pacific/Honolulu";
            const honolulu = calculatePollSchedule({
                ...fridayToSunday,
                now: new Date("2026-07-18T15:00:00.000Z"),
            });
            process.env.TZ = "Asia/Tokyo";
            const tokyo = calculatePollSchedule({
                ...fridayToSunday,
                now: new Date("2026-07-18T15:00:00.000Z"),
            });

            assert.deepEqual(tokyo, honolulu);
        } finally {
            if (originalTimezone === undefined) delete process.env.TZ;
            else process.env.TZ = originalTimezone;
        }
    });

    it("supports every opening and closing weekday with ordered candidate dates", () => {
        for (let pollSendDay = 0; pollSendDay <= 6; pollSendDay++) {
            for (let pollCloseDay = 0; pollCloseDay <= 6; pollCloseDay++) {
                const result = calculatePollSchedule({
                    ...fridayToSunday,
                    now: new Date("2026-07-15T12:00:00.000Z"),
                    pollSendDay,
                    pollCloseDay,
                });
                const expectedLength = (pollSendDay - pollCloseDay + 7) % 7 || 7;

                assert.equal(result.candidateDates.length, expectedLength);
                assert.deepEqual(result.candidateDates, [...result.candidateDates].sort());
                assert.equal(result.cycleKey, result.candidateDates.at(-1));
            }
        }
    });

    it("uses the first same-weekday close strictly after opening", () => {
        const result = calculatePollSchedule({
            ...fridayToSunday,
            now: new Date("2026-07-17T21:00:00.000Z"),
            pollCloseDay: 5,
            pollCloseHour: 18,
            pollCloseMinute: 0,
        });

        assert.equal(result.state, "DUE");
        assert.equal(result.closesAt.toISOString(), "2026-07-24T21:00:00.000Z");
        assert.deepEqual(result.candidateDates, [
            "2026-07-25",
            "2026-07-26",
            "2026-07-27",
            "2026-07-28",
            "2026-07-29",
            "2026-07-30",
            "2026-07-31",
        ]);
    });
});
