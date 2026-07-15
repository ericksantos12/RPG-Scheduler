import { z } from "zod";

const snowflakeSchema = z.string().regex(/^\d{17,20}$/);
const weekdaySchema = z.number().int().min(0).max(6);
const durationSchema = z.number().int().min(30).max(1_440);
const durationHoursSchema = z.number().min(0.5).max(24).multipleOf(0.5);
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const timezoneSchema = z.string().min(1).refine(timezone => {
    try {
        new Intl.DateTimeFormat("en", { timeZone: timezone }).format();
        return true;
    } catch {
        return false;
    }
});
const configurationFieldSchema = z.enum([
    "pollChannelId",
    "resultChannelId",
    "eventVoiceChannelId",
    "pollSendDay",
    "pollSendTime",
    "pollCloseDay",
    "pollCloseTime",
    "eventTime",
    "timezone",
    "eventDurationHours",
    "roster",
]);

const patchSchema = z.discriminatedUnion("field", [
    channelPatch("pollChannelId"),
    channelPatch("resultChannelId"),
    channelPatch("eventVoiceChannelId"),
    weekdayPatch("pollSendDay"),
    weekdayPatch("pollCloseDay"),
    timePatch("pollSendTime", "pollSendHour", "pollSendMinute"),
    timePatch("pollCloseTime", "pollCloseHour", "pollCloseMinute"),
    timePatch("eventTime", "eventHour", "eventMinute"),
    z.object({ field: z.literal("timezone"), value: timezoneSchema }).strict()
        .transform(({ value }) => ({ timezone: value })),
    z.object({ field: z.literal("eventDurationHours"), value: durationHoursSchema }).strict()
        .transform(({ value }) => ({ eventDurationMinutes: value * 60 })),
]);

export type GuildConfiguration = {
    pollChannelId?: string | null;
    resultChannelId?: string | null;
    eventVoiceChannelId?: string | null;
    pollSendDay?: number | null;
    pollSendHour?: number | null;
    pollSendMinute?: number | null;
    pollCloseDay?: number | null;
    pollCloseHour?: number | null;
    pollCloseMinute?: number | null;
    eventHour?: number | null;
    eventMinute?: number | null;
    eventDurationMinutes?: number | null;
    timezone?: string | null;
};

export function parseGuildConfigurationPatch(input: unknown) {
    return patchSchema.parse(input);
}

export function parseConfigurationPage(input: unknown) {
    return z.coerce.number().int().min(1).max(3).parse(input);
}

export function parseConfigurationField(input: unknown) {
    return configurationFieldSchema.parse(input);
}

export type ConfigurationField = z.infer<typeof configurationFieldSchema>;

export function getConfigurationTextInputValue(
    field: ConfigurationField,
    configuration: GuildConfiguration | null | undefined,
) {
    if (field === "pollSendTime") return formatTime(configuration?.pollSendHour, configuration?.pollSendMinute);
    if (field === "pollCloseTime") return formatTime(configuration?.pollCloseHour, configuration?.pollCloseMinute);
    if (field === "eventTime") return formatTime(configuration?.eventHour, configuration?.eventMinute);
    if (field === "timezone") return configuration?.timezone ?? "America/Sao_Paulo";
    if (field === "eventDurationHours") return `${(configuration?.eventDurationMinutes ?? 240) / 60}`;
    return undefined;
}

export function getGuildConfigurationStatus(configuration: GuildConfiguration | null | undefined, rosterCount: number) {
    const pending: string[] = [];

    if (!snowflakeSchema.safeParse(configuration?.pollChannelId).success) pending.push("pollChannelId");
    if (!snowflakeSchema.safeParse(configuration?.resultChannelId).success) pending.push("resultChannelId");
    if (!snowflakeSchema.safeParse(configuration?.eventVoiceChannelId).success) pending.push("eventVoiceChannelId");
    if (!weekdaySchema.safeParse(configuration?.pollSendDay).success) pending.push("pollSendDay");
    if (!validTime(configuration?.pollSendHour, configuration?.pollSendMinute)) pending.push("pollSendTime");
    if (!weekdaySchema.safeParse(configuration?.pollCloseDay).success) pending.push("pollCloseDay");
    if (!validTime(configuration?.pollCloseHour, configuration?.pollCloseMinute)) pending.push("pollCloseTime");
    if (!validTime(configuration?.eventHour, configuration?.eventMinute)) pending.push("eventTime");
    if (!durationSchema.safeParse(configuration?.eventDurationMinutes).success) pending.push("eventDurationHours");
    if (!timezoneSchema.safeParse(configuration?.timezone).success) pending.push("timezone");
    if (!Number.isInteger(rosterCount) || rosterCount < 1 || rosterCount > 25) pending.push("roster");

    return { ready: pending.length === 0, pending };
}

function channelPatch<const Field extends "pollChannelId" | "resultChannelId" | "eventVoiceChannelId">(field: Field) {
    return z.object({ field: z.literal(field), value: snowflakeSchema }).strict()
        .transform(({ value }) => ({ [field]: value }) as Record<Field, string>);
}

function weekdayPatch<const Field extends "pollSendDay" | "pollCloseDay">(field: Field) {
    return z.object({ field: z.literal(field), value: weekdaySchema }).strict()
        .transform(({ value }) => ({ [field]: value }) as Record<Field, number>);
}

function timePatch<
    const Field extends "pollSendTime" | "pollCloseTime" | "eventTime",
    const Hour extends "pollSendHour" | "pollCloseHour" | "eventHour",
    const Minute extends "pollSendMinute" | "pollCloseMinute" | "eventMinute",
>(field: Field, hour: Hour, minute: Minute) {
    return z.object({ field: z.literal(field), value: timeSchema }).strict()
        .transform(({ value }) => {
            const [hours, minutes] = value.split(":").map(Number);
            return { [hour]: hours, [minute]: minutes } as Record<Hour | Minute, number>;
        });
}

function validTime(hour: number | null | undefined, minute: number | null | undefined) {
    return Number.isInteger(hour) && hour! >= 0 && hour! <= 23
        && Number.isInteger(minute) && minute! >= 0 && minute! <= 59;
}

function formatTime(hour: number | null | undefined, minute: number | null | undefined) {
    if (!validTime(hour, minute)) return undefined;
    return `${hour!.toString().padStart(2, "0")}:${minute!.toString().padStart(2, "0")}`;
}
