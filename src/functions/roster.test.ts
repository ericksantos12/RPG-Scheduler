import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { replaceGuildRoster, validateRosterCandidates, type RosterRepository } from "./roster.js";

const member = (userId: string) => ({ userId, isBot: false, isGuildMember: true });

describe("validateRosterCandidates", () => {
    it("accepts rosters with one through twenty-five members", () => {
        assert.deepEqual(validateRosterCandidates([member("1")]), ["1"]);
        assert.equal(validateRosterCandidates(Array.from({ length: 25 }, (_, index) => member(`${index + 1}`))).length, 25);
    });

    it("rejects empty and oversized rosters", () => {
        assert.throws(() => validateRosterCandidates([]));
        assert.throws(() => validateRosterCandidates(Array.from({ length: 26 }, (_, index) => member(`${index + 1}`))));
    });

    it("rejects bots and users outside the guild", () => {
        assert.throws(() => validateRosterCandidates([{ userId: "1", isBot: true, isGuildMember: true }]));
        assert.throws(() => validateRosterCandidates([{ userId: "1", isBot: false, isGuildMember: false }]));
    });

    it("rejects duplicate user IDs", () => {
        assert.throws(() => validateRosterCandidates([member("1"), member("1")]));
    });
});

describe("replaceGuildRoster", () => {
    it("replaces the complete roster", async () => {
        const repository = new FakeRosterRepository(["old"]);

        const result = await replaceGuildRoster("guild", [member("1"), member("2")], repository);

        assert.deepEqual(result, ["1", "2"]);
        assert.deepEqual(repository.members, ["1", "2"]);
    });

    it("preserves the previous roster when persistence fails", async () => {
        const repository = new FakeRosterRepository(["old"], true);

        await assert.rejects(() => replaceGuildRoster("guild", [member("1")], repository));
        assert.deepEqual(repository.members, ["old"]);
    });
});

class FakeRosterRepository implements RosterRepository {
    constructor(public members: string[], private readonly shouldFail = false) { }

    async replace(_guildId: string, userIds: string[]) {
        if (this.shouldFail) throw new Error("persistence failed");
        this.members = [...userIds];
    }
}
