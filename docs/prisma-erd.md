# Prisma ERD

Generated from the current Prisma schema files in `prisma/models/`.

```mermaid
erDiagram
    GUILD ||--o{ GUILD_CHANNEL : has
    GUILD ||--o{ MEMBER : has
    GUILD ||--o{ POLL : has
    POLL ||--o{ POLL_RESPONSE : has

    GUILD {
        String id PK
        DateTime createdAt
        DateTime updatedAt
        String pollChannelId
        String resultChannelId
        Int sendDay
        Int sendHour
        Int sendMinute
        Int deadlineDay
        Int deadlineHour
        Int deadlineMinute
        String timezone
        Int eventHour
        Int eventMinute
        Int eventDurationMinutes
    }

    GUILD_CHANNEL {
        String name PK
        String id
        String url
        String guildId FK
    }

    MEMBER {
        String id PK
        String guildId PK,FK
        DateTime createdAt
        DateTime updatedAt
    }

    POLL {
        String id PK
        PollStatus status
        DateTime sentAt
        DateTime closesAt
        String messageId
        String guildId FK
        DateTime createdAt
        DateTime updatedAt
    }

    POLL_RESPONSE {
        String id PK
        String userId
        IntArray selectedDays
        String pollId FK
        DateTime createdAt
        DateTime updatedAt
    }
```

## Notes

- `Guild` maps to table `guilds`.
- `GuildChannel` maps to table `guild_channels`.
- `Member` maps to table `members` and uses composite primary key `[id, guildId]`.
- `Poll` maps to table `polls` and cascades on guild deletion.
- `PollResponse` maps to table `poll_responses`, cascades on poll deletion, and has a unique constraint on `[pollId, userId]`.
- `PollStatus` is an enum mapped to `poll_status` with values `OPEN` and `CLOSED`.
- Nullable fields in Prisma are shown without optional markers because Mermaid ER syntax does not render Prisma nullability directly.
