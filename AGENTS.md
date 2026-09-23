# AGENTS.md — RPG-Scheduler

This file documents what you need to know to work effectively in this repository.

## Project Overview

This is a **Discord bot** built on top of the **Constatic Base** framework (`@constatic/base`, version `1.5.9`). It is a TypeScript/ESM project using `discord.js` 14.26.2, Prisma with PostgreSQL, and Zod for environment validation.

- **Runtime**: Node.js 20.12+ (required).
- **Module system**: ESM only (`"type": "module"`).
- **Entry point**: `src/index.ts` → calls `bootstrap({ meta: import.meta, env })` from `@constatic/base`.
- **Build output**: `build/` (gitignored).

## Essential Commands

All commands are defined in `package.json`:

| Command | Purpose |
|---------|---------|
| `npm run dev` | Run the bot in development using `.env`. |
| `npm run dev:dev` | Run the bot in development using `.env.dev`. |
| `npm run watch` | Run the bot in watch mode using `.env`. |
| `npm run watch:dev` | Run the bot in watch mode using `.env.dev`. |
| `npm run build` | Compile the project to `build/` using `tsup`. |
| `npm start` | Run the compiled bot from `build/` using `.env`; runs `prisma migrate deploy` first via `prestart`. |
| `npm run start:dev` | Run the compiled bot using `.env.dev`. |
| `npm run check` | Type-check the project with `tsc --noEmit`. |

Additional lifecycle hooks:

- `postinstall`: runs `prisma generate` after `npm install`.
- `prestart`: runs `prisma migrate deploy` before `npm start`.

### Picking the right environment file

The project supports dual environments:

- `.env` → production/default.
- `.env.dev` → development.

Scripts with the `:dev` suffix load `.env.dev`; scripts without it load `.env`.

## Environment Variables

Defined/validated in `src/env.ts`:

| Variable | Required | Notes |
|----------|----------|-------|
| `BOT_TOKEN` | Yes | Discord bot token. |
| `DATABASE_URL` | Yes | PostgreSQL connection URL. |
| `WEBHOOK_LOGS_URL` | No | Optional webhook URL for logs. |
| `GUILD_ID` | No | If set, guild-restricted commands are registered for this guild automatically by `setupCreators()`. |
| `NODE_OPTIONS` | No | Optional Node.js flags. |

The `.env.example` file only shows `BOT_TOKEN`, `NODE_OPTIONS`, and `DATABASE_URL`, but the codebase validates additional variables.

## Project Structure

```text
src/
  index.ts          # Entry point; bootstraps the bot.
  env.ts            # Environment validation with Zod.
  constants.ts      # Injects a global `constants` object from constants.json.
  discord/
    index.ts        # Exports createCommand/createEvent/createResponder creators.
    commands/       # Slash/context-menu commands.
      configurar.ts # /configurar - painel de configuração da mesa (3 páginas)
      poll.ts       # /sondagem abrir|fechar - gerencia sondagens de disponibilidade
    events/         # discord.js event listeners.
      poll-scheduler.ts # inicia o scheduler de sondagens no clientReady
    responders/     # Interaction responders (buttons, selects, modals).
      buttons/      # Button responders.
        guild-configuration.ts # configuration/page/:page, configuration/edit/:field/:page
        poll-closing.ts        # poll/close-confirm/:pollId, poll/close-cancel/:pollId
        poll-response.ts       # poll/respond/:pollId
      modals/       # Modal responders.
        guild-configuration.ts # configuration/submit/:field/:page
        poll-response.ts       # poll/submit/:pollId
      selects/      # Select menu responders.
        poll-decision.ts       # poll/decision/:pollId
  database/
    index.ts        # Exports the Prisma client instance.
    prisma/         # Generated Prisma client output (do not edit).
  functions/        # Shared business-logic helpers.
    guild-configuration.ts  # CRUD de configuração da mesa
    roster.ts               # gestão de membros da mesa
    poll-cycle.ts           # cálculo de ciclos de sondagem
    poll-schedule.ts        # cálculo de janelas de agendamento
    poll-opening.ts         # abertura de sondagens
    poll-response.ts        # persistência de respostas
    poll-closing.ts         # fechamento e publicação de resultados
    poll-decision.ts        # motor de decisão (unanimidade/maioria)
    poll-scheduler.ts       # worker de sondagens agendadas (tick ≤60s)
    prisma-poll-response.ts # adapter Prisma para respostas

prisma/
  schema.prisma     # Prisma entry schema.
  models/           # Per-model schema files (guild.prisma, poll.prisma, roster-member.prisma).

constants.json      # Bot-wide constants, injected as a global.
```

Note: `package.json` defines subpath imports for `#server`, `#menus`, `#tools`, `#lib/*`, `#shared/*`, `#types/*`, and `#emojis`, but the corresponding source directories/files do not currently exist. They are reserved for future expansion and are valid import targets.

## Architecture and Control Flow

1. **Bootstrap**: `src/index.ts` validates env vars and calls `bootstrap({ meta: import.meta, env })`.
2. **Module auto-discovery**: `@constatic/base` dynamically imports every file matching `./discord/**/*.{js,ts,jsx,tsx}` (relative to `src/index.ts`), excluding `./discord/index.{js,ts,jsx,tsx}`.
3. **Registration**: Commands, events, and responders are registered via side-effect calls to `createCommand`, `createEvent`, and `createResponder` exported from `src/discord/index.ts`.
4. **Runtime**: The framework wires everything into a `discord.js` `Client`, registers global error handlers (`uncaughtException`, `unhandledRejection`), and logs in.

Because modules are loaded for side effects, simply adding a file under `src/discord/commands/`, `src/discord/events/`, or `src/discord/responders/` is enough to register it. There is no manual import list.

## Code Patterns

### Commands

```ts
import { createCommand } from "#base";
import { ApplicationCommandType } from "discord.js";

createCommand({
    name: "ping",
    description: "Replies with pong",
    type: ApplicationCommandType.ChatInput,
    async run(interaction) {
        await interaction.reply({ content: "Pong!" });
    },
});
```

- Commands live in `src/discord/commands/`.
- `type` defaults to `ApplicationCommandType.ChatInput`.
- Set `global: true` to register the command globally; otherwise Constatic treats it as guild-scoped and uses `GUILD_ID` from the environment.

### Responders

Responders match interaction `customId`s using router-style paths.

```ts
import { createResponder } from "#base";
import { ResponderType } from "@constatic/base";

createResponder({
    customId: "counter/:current",
    types: [ResponderType.Button],
    parse: params => ({ current: Number.parseInt(params.current) }),
    async run(interaction, { current }) {
        await interaction.update(...);
    },
});
```

- `types` is an array of `ResponderType` values (Button, StringSelect, Modal, etc.).
- `parse` can be a plain function or a Zod schema’s `.parse` method.
- `cache` controls the Discord.js cache type (e.g., `"cached"`).

### Components V2 and Modals

This project can use Discord Components V2 through `discord.js` 14.26.2 and `@magicyan/discord`.

Use Constatic normally:

- `createResponder` handles routed `customId`s for buttons, selects, and modal submits.
- `ResponderType.Button` should be used for buttons that open modals.
- `ResponderType.Modal` should be used for the modal submit interaction.
- `ResponderType.StringSelect` is for select interactions in messages, not for final modal submission.

Components V2 support important modal capabilities:

- `StringSelectMenuBuilder`, `UserSelectMenuBuilder`, `RoleSelectMenuBuilder`, `MentionableSelectMenuBuilder`, and `ChannelSelectMenuBuilder` can be used inside modals.
- Select menus inside modals must be wrapped in a `LabelBuilder`/label component, not a legacy `ActionRow`.
- `StringSelectMenuBuilder` supports `minValues` and `maxValues`, so multi-select modals are valid.
- Modal select values are received when the modal is submitted.

Prefer wrappers from `@magicyan/discord` when they fit:

- `createModal`
- `createLabel`
- `createModalFields`
- `createTextDisplay`
- `createContainer`
- `createSection`
- `createRow`

For Components V2 messages:

- Use the `IsComponentsV2` flag.
- Do not mix Components V2 layouts with normal `content`/`embeds`; use `TextDisplay`, `Container`, `Section`, etc.
- The sample `src/discord/commands/public/counter.ts` demonstrates a Components V2 message with `createContainer` and `createSection`.

For modal-based availability flows, the expected pattern is:

1. Public poll message has a button with a routed `customId`, e.g. `poll/respond/:pollId`.
2. Button responder validates the poll and calls `interaction.showModal(...)`.
3. The modal contains a labeled multi-select for weekdays.
4. Modal submit responder persists the selected days.

### Commands

### `/configurar`
Painel de configuração da mesa com 3 páginas navegáveis. Requer permissão `ManageGuild`. Mostra:
- Dias úteis disponíveis para sondagens
- Canal de sondagens e canal de resultados
- Timezone e horário do evento

Responders relacionados:
- `configuration/page/:page` - navegação entre páginas
- `configuration/edit/:field/:page` - abre modal de edição
- `configuration/submit/:field/:page` - salva mudança

### `/sondagem`
Comando com subcomandos `abrir` e `fechar`. Requer permissão `ManageGuild`.

- `abrir` - abre uma nova sondagem de disponibilidade
- `fechar` - fecha a sondagem ativa

Responders relacionados:
- `poll/respond/:pollId` - botão para responder
- `poll/submit/:pollId` - modal de submissão de disponibilidade
- `poll/close-confirm/:pollId` - confirma fechamento antecipado
- `poll/close-cancel/:pollId` - cancela fechamento
- `poll/decision/:pollId` - select para decisão administrativa

## Events

```ts
import { createEvent } from "#base";

createEvent({
    name: "clientReady",
    async run(client) {
        // inicia o scheduler de sondagens
        startPollScheduler({ /* dependencies */ });
    },
});
```

The framework ensures `clientReady` events run once. The bot uses this to start the poll scheduler worker.

## Database / Prisma

- Prisma schema is split: `prisma/schema.prisma` plus per-model files in `prisma/models/`.
- Datasource: PostgreSQL.
- Generator: `prisma-client` (custom generator), outputting to `src/database/prisma/`.
- Import the client from `src/database/index.ts` (`import { prisma } from "#database"`) which re-exports the generated `PrismaClient`.
- **Do not edit files under `src/database/prisma/`**; they are regenerated by `prisma generate`.

### Prisma environment switching

`prisma.config.ts` loads `.env` by default, or `.env.dev` when `--dev` is passed after `--` in Prisma CLI commands:

```bash
npx prisma migrate dev -- --dev   # uses .env.dev
npx prisma migrate dev            # uses .env
```

### Prisma migration policy

- **Never create, write, copy, or edit a migration SQL file manually.**
- Always change the Prisma models first, then generate and apply the migration with `npx prisma migrate dev --name <migration_name>`.
- Use `npx prisma migrate deploy` only to apply migration files that were previously generated by the Prisma CLI.
- Do not use `prisma migrate diff` to synthesize a migration file for this repository.
- If `prisma migrate dev` requires an interactive terminal or cannot complete, stop and ask the user to run the Prisma CLI. Do not work around it with handwritten SQL.
- Never modify an already applied migration. Resolve failures through the Prisma CLI and an explicitly approved database reset when necessary.

## Path Aliases

The project uses subpath imports defined in both `tsconfig.json` and `package.json`:

| Alias | Target |
|-------|--------|
| `#env` | `src/env.ts` |
| `#base` | `src/discord/index.ts` |
| `#functions` | `src/functions/index.ts` |
| `#database` | `src/database/index.ts` |
| `#server` | `src/server/index.ts` (reserved) |
| `#menus` | `src/menus/index.ts` (reserved) |
| `#tools` | `src/tools/index.ts` (reserved) |
| `#lib/*` | `src/lib/*` (reserved) |
| `#shared/*` | `src/shared/*` (reserved) |
| `#types/*` | `src/@types/*` |
| `#emojis` | `emojis.json` (reserved) |

After building, `package.json` maps these aliases to `build/...` so the compiled code resolves correctly.

## Global Constants

`src/constants.ts` imports `constants.json` and assigns it to `globalThis.constants` as a frozen object. This makes `constants` available globally without importing it. The file also augments the global TypeScript declaration.

Current constants are mostly color hex codes used across the bot.

## Build System

- `tsup.config.ts`: ESM output, target `esnext`, no bundling (`bundle: false`), no splitting. Entry glob: `src/**/*.ts` excluding `*.d.ts`, `*.spec.ts`, and `*.test.ts`.
- `tsconfig.json`: Extends `@constatic/base/tsconfig`, `rootDir: "./src"`, `outDir: "./build"`.
- Because `bundle` is false and `splitting` is false, the build is a near 1:1 copy of `src/` into `build/` with compiled files retaining `.js` extensions.

## Testing

The project uses Node.js test runner (`node --test`). Test files follow the `*.test.ts` convention alongside their implementation files in `src/functions/`.

Run tests with:
```bash
npm test
```

Current test coverage:
- `guild-configuration.test.ts` - validação de configuração
- `roster.test.ts` - gestão de membros
- `poll-cycle.test.ts` - cálculo de ciclos
- `poll-schedule.test.ts` - janelas de agendamento
- `poll-opening.test.ts` - abertura de sondagens
- `poll-response.test.ts` - persistência de respostas
- `poll-closing.test.ts` - fechamento e resultados
- `poll-decision.test.ts` - motor de decisão
- `poll-scheduler.test.ts` - worker de sondagens

## Important Gotchas

1. **ESM import extensions**: Always use `.js` extensions in imports, even for `.ts` source files (e.g., `import { prisma } from "./prisma/client.js"`).
2. **Side-effect registration**: Files under `src/discord/` are registered purely by being imported. Do not export a function and forget to call `createCommand`/`createEvent`/`createResponder`.
3. **Do not import `src/discord/index.ts` from command/event/responder files**: `src/discord/index.ts` is excluded from auto-loading and only exists to expose the creators. Import creators from `#base` instead.
4. **Prisma client source is generated locally**: Import `PrismaClient` from `./prisma/client.js` inside `src/database/` and use the exported `prisma` instance everywhere else. The generated client still imports the `@prisma/client` runtime, so `@prisma/client` must remain a direct dependency at the same version as the Prisma CLI.
5. **`GUILD_ID` auto-injection**: When `GUILD_ID` is present, Constatic injects it as the default guild for non-global commands. Explicit `global: true` overrides this.
6. **Components V2**: Components V2 are supported by the installed `discord.js` and `@magicyan/discord` versions. Message layouts such as containers/sections require the `IsComponentsV2` flag and should use V2 content components instead of `content`/`embeds`. Modals can contain select menus in Components V2, but selects must be wrapped in labels. For modal flows, handle the button with `ResponderType.Button`. In the installed Constatic version, a modal opened from a message component is dispatched as `ResponderType.ModalComponent`; register both `Modal` and `ModalComponent` when the same submit route may originate from a message.
7. **`createDate` helper**: `@magicyan/discord` exports `createDate`, which is used to serialize dates into responder `customId`s (e.g., `/remind/${now.toISOString()}`). Ensure round-tripping is safe for the route parameter.
8. **No linter**: There is no ESLint/Prettier configuration. The only enforced check is `tsc --noEmit`.
9. **Reserved directories**: `src/server/`, `src/menus/`, `src/tools/`, `src/lib/`, `src/shared/`, `src/@types/`, and `emojis.json` are referenced by path aliases but do not exist yet. Creating them is fine; the aliases are already wired.

## External Documentation

- Constatic Base docs: https://constatic-docs.vercel.app/docs/discord/start
- Constatic CLI: https://github.com/rinckodev/constatic/tree/master/tools/cli
