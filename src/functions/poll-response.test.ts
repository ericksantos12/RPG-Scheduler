import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    getPollAvailability,
    PollResponseError,
    submitPollAvailability,
    type PollResponseRecord,
    type PollResponseRepository,
} from "./poll-response.js";

const now = new Date("2026-07-19T20:00:00Z");

describe("poll responses", () => {
    it("returns candidates and the previous response for a participant", async () => {
        const repository = new FakePollResponseRepository(pollRecord({ selectedDates: ["2026-07-21"] }));

        const availability = await getPollAvailability(request(), repository);

        assert.deepEqual(availability.selectedDates, ["2026-07-21"]);
        assert.deepEqual(availability.candidateDates, ["2026-07-20", "2026-07-21"]);
    });

    it("rejects users outside the participant snapshot", async () => {
        const repository = new FakePollResponseRepository(pollRecord({ isParticipant: false }));

        await assert.rejects(
            () => getPollAvailability(request(), repository),
            (error: unknown) => error instanceof PollResponseError && error.code === "NOT_PARTICIPANT",
        );
    });

    it("rejects another guild, non-open polls, and the exact deadline", async () => {
        const cases: [Partial<PollResponseRecord>, Date, string][] = [
            [{ guildId: "other" }, now, "WRONG_GUILD"],
            [{ status: "CLOSED" }, now, "NOT_OPEN"],
            [{ closesAt: now }, now, "CLOSED"],
        ];

        for (const [overrides, instant, code] of cases) {
            const repository = new FakePollResponseRepository(pollRecord(overrides));
            await assert.rejects(
                () => getPollAvailability(request(instant), repository),
                (error: unknown) => error instanceof PollResponseError && error.code === code,
            );
        }
    });

    it("rejects empty, duplicate, and out-of-cycle dates", async () => {
        for (const selectedDates of [
            [],
            ["2026-07-20", "2026-07-20"],
            ["2026-07-22"],
        ]) {
            const repository = new FakePollResponseRepository(pollRecord());
            await assert.rejects(
                () => submitPollAvailability({ ...request(), selectedDates }, repository),
                (error: unknown) => error instanceof PollResponseError && error.code === "INVALID_DATES",
            );
        }
    });

    it("replaces the previous response and returns participant progress", async () => {
        const repository = new FakePollResponseRepository(pollRecord({ selectedDates: ["2026-07-20"] }));

        const result = await submitPollAvailability({
            ...request(),
            selectedDates: ["2026-07-21"],
        }, repository);

        assert.deepEqual(result.selectedDates, ["2026-07-21"]);
        assert.equal(result.responseCount, 1);
        assert.equal(result.participantCount, 2);
        assert.deepEqual(repository.record?.selectedDates, ["2026-07-21"]);
    });

    it("counts participants with responses rather than submit attempts", async () => {
        const repository = new FakePollResponseRepository(pollRecord({ selectedDates: ["2026-07-20"] }));

        await submitPollAvailability({ ...request(), selectedDates: ["2026-07-21"] }, repository);
        const result = await submitPollAvailability({ ...request(), selectedDates: ["2026-07-20"] }, repository);

        assert.equal(result.responseCount, 1);
    });

    it("preserves the previous response when persistence fails", async () => {
        const repository = new FakePollResponseRepository(pollRecord({ selectedDates: ["2026-07-20"] }));
        repository.failSave = true;

        await assert.rejects(() => submitPollAvailability({
            ...request(),
            selectedDates: ["2026-07-21"],
        }, repository));
        assert.deepEqual(repository.record?.selectedDates, ["2026-07-20"]);
    });
});

function request(instant = now) {
    return { pollId: "poll", userId: "member", guildId: "guild", now: instant };
}

function pollRecord(overrides: Partial<PollResponseRecord> = {}): PollResponseRecord {
    return {
        pollId: "poll",
        guildId: "guild",
        status: "OPEN",
        closesAt: new Date("2026-07-19T23:00:00Z"),
        candidateDates: ["2026-07-20", "2026-07-21"],
        selectedDates: [],
        isParticipant: true,
        responseCount: 0,
        participantCount: 2,
        ...overrides,
    };
}

class FakePollResponseRepository implements PollResponseRepository {
    failSave = false;

    constructor(public record: PollResponseRecord | null) { }

    async findForParticipant() {
        return this.record ? structuredClone(this.record) : null;
    }

    async saveResponse(input: Parameters<PollResponseRepository["saveResponse"]>[0]) {
        if (this.failSave) throw new Error("transaction failed");
        if (!this.record) return null;
        this.record = {
            ...this.record,
            selectedDates: [...input.selectedDates],
            responseCount: this.record.responseCount || 1,
        };
        return structuredClone(this.record);
    }
}
