import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decidePoll } from "./poll-decision.js";

const candidateDates = ["2026-07-20", "2026-07-21", "2026-07-22"];
const participantIds = ["one", "two", "three"];

describe("decidePoll", () => {
    it("selects exactly one unanimous date automatically", () => {
        const result = decidePoll({
            candidateDates,
            participantIds,
            responses: [
                { userId: "one", selectedDates: ["2026-07-20", "2026-07-21"] },
                { userId: "two", selectedDates: ["2026-07-20"] },
                { userId: "three", selectedDates: ["2026-07-20", "2026-07-22"] },
            ],
        });

        assert.equal(result.type, "UNANIMOUS");
        assert.equal(result.selectedDate, "2026-07-20");
        assert.deepEqual(result.candidates, []);
        assert.equal(result.decisionMaxCount, 3);
    });

    it("returns only unanimous dates when full consensus is tied", () => {
        const result = decidePoll({
            candidateDates,
            participantIds,
            responses: participantIds.map(userId => ({
                userId,
                selectedDates: ["2026-07-20", "2026-07-22"],
            })),
        });

        assert.equal(result.type, "ADMIN_FULL_CONSENSUS_TIE");
        assert.deepEqual(result.candidates.map(candidate => candidate.date), ["2026-07-20", "2026-07-22"]);
        assert.ok(result.candidates.every(candidate => candidate.percentage === 100));
    });

    it("returns every leader when no date is unanimous", () => {
        const result = decidePoll({
            candidateDates,
            participantIds,
            responses: [
                { userId: "one", selectedDates: ["2026-07-20", "2026-07-21"] },
                { userId: "two", selectedDates: ["2026-07-20", "2026-07-21"] },
            ],
        });

        assert.equal(result.type, "ADMIN_NO_CONSENSUS");
        assert.deepEqual(result.candidates.map(candidate => candidate.date), ["2026-07-20", "2026-07-21"]);
        assert.equal(result.decisionMaxCount, 2);
        assert.ok(result.candidates.every(candidate => candidate.percentage === 66.7));
    });

    it("requires an administrator for one best date below full consensus", () => {
        const result = decidePoll({
            candidateDates,
            participantIds,
            responses: [{ userId: "one", selectedDates: ["2026-07-21"] }],
        });

        assert.equal(result.type, "ADMIN_NO_CONSENSUS");
        assert.deepEqual(result.candidates.map(candidate => candidate.date), ["2026-07-21"]);
    });

    it("keeps absent participants in the percentage denominator", () => {
        const result = decidePoll({
            candidateDates: ["2026-07-20"],
            participantIds: ["one", "two"],
            responses: [{ userId: "one", selectedDates: ["2026-07-20"] }],
        });

        assert.equal(result.availability[0]?.availableCount, 1);
        assert.equal(result.availability[0]?.percentage, 50);
        assert.deepEqual(result.absentUserIds, ["two"]);
    });

    it("returns all dates at zero percent when nobody responds", () => {
        const result = decidePoll({ candidateDates, participantIds, responses: [] });

        assert.equal(result.type, "ADMIN_NO_CONSENSUS");
        assert.deepEqual(result.candidates.map(candidate => candidate.date), candidateDates);
        assert.ok(result.candidates.every(candidate => candidate.availableCount === 0 && candidate.percentage === 0));
        assert.deepEqual(result.absentUserIds, participantIds);
    });

    it("rejects malformed snapshots and responses before calculating", () => {
        const invalidInputs = [
            { candidateDates: ["2026-07-20", "2026-07-20"], participantIds, responses: [] },
            { candidateDates: ["2026-02-30"], participantIds, responses: [] },
            { candidateDates, participantIds: ["one", "one"], responses: [] },
            { candidateDates, participantIds, responses: [
                { userId: "one", selectedDates: [] },
                { userId: "one", selectedDates: ["2026-07-20"] },
            ] },
            { candidateDates, participantIds, responses: [{ userId: "outsider", selectedDates: ["2026-07-20"] }] },
            { candidateDates, participantIds, responses: [{ userId: "one", selectedDates: ["2026-07-20", "2026-07-20"] }] },
            { candidateDates, participantIds, responses: [{ userId: "one", selectedDates: ["2026-07-23"] }] },
        ];

        for (const input of invalidInputs) assert.throws(() => decidePoll(input));
    });
});
