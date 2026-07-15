export type RosterCandidate = {
    userId: string;
    isBot: boolean;
    isGuildMember: boolean;
};

export interface RosterRepository {
    replace(guildId: string, userIds: string[]): Promise<void>;
}

export function validateRosterCandidates(candidates: readonly RosterCandidate[]) {
    if (candidates.length < 1 || candidates.length > 25) {
        throw new RangeError("Roster must contain between 1 and 25 members");
    }

    const userIds = candidates.map(candidate => candidate.userId);
    if (new Set(userIds).size !== userIds.length) throw new Error("Roster contains duplicate users");
    if (candidates.some(candidate => candidate.isBot)) throw new Error("Bots cannot join the roster");
    if (candidates.some(candidate => !candidate.isGuildMember)) throw new Error("Roster contains users outside the guild");

    return userIds;
}

export async function replaceGuildRoster(
    guildId: string,
    candidates: readonly RosterCandidate[],
    repository: RosterRepository,
) {
    const userIds = validateRosterCandidates(candidates);
    await repository.replace(guildId, userIds);
    return userIds;
}
