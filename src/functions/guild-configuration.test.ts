import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    getGuildConfigurationStatus,
    getConfigurationTextInputValue,
    parseConfigurationField,
    parseConfigurationPage,
    parseGuildConfigurationPatch,
} from "./guild-configuration.js";

const completeConfiguration = {
    pollChannelId: "123456789012345678",
    resultChannelId: "223456789012345678",
    eventVoiceChannelId: "323456789012345678",
    pollSendDay: 5,
    pollSendHour: 18,
    pollSendMinute: 30,
    pollCloseDay: 0,
    pollCloseHour: 22,
    pollCloseMinute: 0,
    eventHour: 20,
    eventMinute: 0,
    eventDurationMinutes: 240,
    timezone: "America/Sao_Paulo",
};

describe("parseGuildConfigurationPatch", () => {
    it("normalizes the lower and upper time boundaries", () => {
        assert.deepEqual(
            parseGuildConfigurationPatch({ field: "pollSendTime", value: "00:00" }),
            { pollSendHour: 0, pollSendMinute: 0 },
        );
        assert.deepEqual(
            parseGuildConfigurationPatch({ field: "pollCloseTime", value: "23:59" }),
            { pollCloseHour: 23, pollCloseMinute: 59 },
        );
    });

    it("rejects invalid time values", () => {
        for (const value of ["24:00", "23:60", "9:00", "09:0", "invalid"]) {
            assert.throws(() => parseGuildConfigurationPatch({ field: "eventTime", value }));
        }
    });

    it("accepts weekdays from zero through six", () => {
        assert.deepEqual(
            parseGuildConfigurationPatch({ field: "pollSendDay", value: 0 }),
            { pollSendDay: 0 },
        );
        assert.deepEqual(
            parseGuildConfigurationPatch({ field: "pollCloseDay", value: 6 }),
            { pollCloseDay: 6 },
        );
    });

    it("rejects weekdays outside zero through six", () => {
        for (const value of [-1, 7, 1.5]) {
            assert.throws(() => parseGuildConfigurationPatch({ field: "pollSendDay", value }));
        }
    });

    it("accepts valid IANA timezones and rejects invalid ones", () => {
        assert.deepEqual(
            parseGuildConfigurationPatch({ field: "timezone", value: "America/Sao_Paulo" }),
            { timezone: "America/Sao_Paulo" },
        );
        assert.throws(() => parseGuildConfigurationPatch({ field: "timezone", value: "Mars/Olympus" }));
    });

    it("accepts durations from half an hour through twenty-four hours", () => {
        assert.deepEqual(
            parseGuildConfigurationPatch({ field: "eventDurationHours", value: 0.5 }),
            { eventDurationMinutes: 30 },
        );
        assert.deepEqual(
            parseGuildConfigurationPatch({ field: "eventDurationHours", value: 24 }),
            { eventDurationMinutes: 1_440 },
        );
    });

    it("rejects durations outside the supported range", () => {
        for (const value of [0.25, 24.5, 1.25]) {
            assert.throws(() => parseGuildConfigurationPatch({ field: "eventDurationHours", value }));
        }
    });

    it("accepts Discord snowflakes for channel fields", () => {
        assert.deepEqual(
            parseGuildConfigurationPatch({ field: "pollChannelId", value: "123456789012345678" }),
            { pollChannelId: "123456789012345678" },
        );
    });

    it("rejects unknown fields and malformed channel IDs", () => {
        assert.throws(() => parseGuildConfigurationPatch({ field: "unknown", value: "test" }));
        assert.throws(() => parseGuildConfigurationPatch({ field: "pollChannelId", value: "channel" }));
    });
});

describe("parseConfigurationPage", () => {
    it("accepts pages one through three", () => {
        assert.equal(parseConfigurationPage("1"), 1);
        assert.equal(parseConfigurationPage("2"), 2);
        assert.equal(parseConfigurationPage("3"), 3);
    });

    it("rejects pages outside the panel", () => {
        for (const value of ["0", "4", "one", "1.5"]) {
            assert.throws(() => parseConfigurationPage(value));
        }
    });
});

describe("parseConfigurationField", () => {
    it("accepts known editors and rejects unknown fields", () => {
        assert.equal(parseConfigurationField("pollChannelId"), "pollChannelId");
        assert.equal(parseConfigurationField("roster"), "roster");
        assert.throws(() => parseConfigurationField("unknown"));
    });
});

describe("getConfigurationTextInputValue", () => {
    it("omits unset time values from Discord text inputs", () => {
        assert.equal(getConfigurationTextInputValue("pollSendTime", null), undefined);
        assert.equal(getConfigurationTextInputValue("pollCloseTime", {}), undefined);
    });

    it("formats configured time values", () => {
        assert.equal(getConfigurationTextInputValue("pollSendTime", { pollSendHour: 9, pollSendMinute: 5 }), "09:05");
        assert.equal(getConfigurationTextInputValue("pollCloseTime", { pollCloseHour: 23, pollCloseMinute: 59 }), "23:59");
    });

    it("formats the stored duration in hours", () => {
        assert.equal(getConfigurationTextInputValue("eventDurationHours", { eventDurationMinutes: 240 }), "4");
        assert.equal(getConfigurationTextInputValue("eventDurationHours", { eventDurationMinutes: 90 }), "1.5");
    });
});

describe("getGuildConfigurationStatus", () => {
    it("marks complete configuration and roster as ready", () => {
        assert.deepEqual(getGuildConfigurationStatus(completeConfiguration, 5), {
            ready: true,
            pending: [],
        });
    });

    it("lists missing configuration options", () => {
        assert.deepEqual(getGuildConfigurationStatus({ timezone: "America/Sao_Paulo" }, 1), {
            ready: false,
            pending: [
                "pollChannelId",
                "resultChannelId",
                "eventVoiceChannelId",
                "pollSendDay",
                "pollSendTime",
                "pollCloseDay",
                "pollCloseTime",
                "eventTime",
                "eventDurationHours",
            ],
        });
    });

    it("requires between one and twenty-five roster members", () => {
        assert.deepEqual(getGuildConfigurationStatus(completeConfiguration, 0), {
            ready: false,
            pending: ["roster"],
        });
        assert.deepEqual(getGuildConfigurationStatus(completeConfiguration, 26), {
            ready: false,
            pending: ["roster"],
        });
    });
});
