# Todo: RPG Scheduler

**Status:** Aprovado em 2026-07-14

## Phase 0: Baseline

### T00 - Fix dependencies

- [x] Task: Fixar `@constatic/base` em `0.1.1`, adicionar `dotenv` e declarar o runtime `@prisma/client`.
- Acceptance: `package.json` nao usa `latest`; Prisma CLI e client usam a mesma versao; lockfile resolve as versoes aprovadas; instalacao preserva `bootstrap` e `setupCreators`.
- Verify: `npm install`, `npm run check`, `npm run build`.
- Dependencies: nenhuma.
- Files: `package.json`, `package-lock.json`.
- Scope: S.

### T01 - Remove sample modules

- [x] Task: Remover comandos e responder de demonstracao autodetectados.
- Acceptance: `ping`, `counter` e `remind` nao sao mais registrados; nenhum modulo real e afetado.
- Verify: `npm run check`, `npm run build`, inspecao do comando publicado em guilda de teste.
- Dependencies: T00.
- Files: `src/discord/commands/public/ping.ts`, `src/discord/commands/public/counter.ts`, `src/discord/responders/buttons/remind.ts`.
- Scope: S.

### Checkpoint A

- [x] Dependencias sao reproduziveis.
- [x] Exemplos nao aparecem no bot.
- [x] Check e build passam.

## Phase 1: Configuration and Roster

### T02 - Migrate configuration and roster

- [x] Task: Substituir `GuildChannel` e `Member` por `GuildScheduleConfig` e `RosterMember`.
- Acceptance: config suporta rascunho parcial e defaults; roster usa PK composta e cascade; migracao destrutiva aplica em banco vazio.
- Verify: `npx prisma validate -- --dev`, `npx prisma migrate dev --name configure_guild_and_roster -- --dev`, `npx prisma generate -- --dev`, revisar SQL.
- Dependencies: T01.
- Files: `prisma/models/guild.prisma`, `prisma/models/member.prisma`, `prisma/models/roster-member.prisma`, `prisma/migrations/*_configure_guild_and_roster/migration.sql`.
- Scope: M.

### T03 - Validate guild configuration

- [x] Task: Implementar patches unitarios, validacao de canais/dias/horarios/timezone/duracao e prontidao.
- Acceptance: cada patch altera uma opcao; valores invalidos nao escrevem; prontidao exige campos e roster validos; rotas aceitam apenas paginas/campos conhecidos.
- Verify: `npx tsx --test src/functions/guild-configuration.test.ts`.
- Dependencies: T02.
- Files: `src/functions/guild-configuration.ts`, `src/functions/guild-configuration.test.ts`.
- Scope: S.

### T04 - Build `/configurar` panel

- [x] Task: Entregar comando unico e painel efemero Components V2 com tres paginas.
- Acceptance: exige guilda e `ManageGuild`; navegacao atualiza a mesma mensagem; cada linha mostra valor e botao; pendencias e prontidao aparecem.
- Verify: testes de T03, `npm run check`, `npm run build`, navegacao manual.
- Dependencies: T03.
- Files: `src/discord/commands/configurar.ts`, `src/discord/responders/buttons/guild-configuration.ts`, `src/functions/guild-configuration.ts`.
- Scope: M.

### T05 - Edit settings and roster

- [x] Task: Entregar modais V2 para configuracao e substituicao atomica do roster.
- Acceptance: selects em modal usam label e `ResponderType.Modal`; canais/membros sao revalidados; bots/externos/duplicados sao rejeitados; falha preserva estado anterior.
- Verify: `npx tsx --test src/functions/guild-configuration.test.ts src/functions/roster.test.ts`, teste manual dos modais.
- Dependencies: T04.
- Files: `src/functions/roster.ts`, `src/functions/roster.test.ts`, `src/discord/responders/modals/guild-configuration.ts`, `src/functions/guild-configuration.test.ts`.
- Scope: M.

### Checkpoint B

- [ ] Feature 001 passa nos testes e checks manuais.
- [ ] Configuracao incompleta nunca aparece como pronta.
- [ ] Roster e substituido em uma transacao.
- [ ] Check e build passam.

## Phase 2: Manual Poll and Responses

### T06 - Migrate poll snapshots

- [x] Task: Reestruturar `Poll`, criar `PollParticipant`, vincular `PollResponse` ao snapshot e adicionar idempotencia.
- Acceptance: `[guildId, cycleKey]` e unico; resposta usa FK composta; snapshots/estados de publicacao existem; `activeGuildId @unique` impede duas sondagens ativas.
- Verify: Prisma validate/migrate/generate e teste concorrente da constraint unica.
- Dependencies: T05.
- Files: `prisma/models/poll.prisma`, `prisma/migrations/*_add_manual_poll_and_responses/migration.sql`.
- Scope: S.

### T07 - Calculate poll cycle

- [x] Task: Calcular fechamento, `candidateDates` e `cycleKey` com `Date`/`Intl`.
- Acceptance: gera 1 a 7 datas ordenadas; fechamento igual usa proxima ocorrencia; independe do timezone da maquina; offset local e preservado.
- Verify: `npx tsx --test src/functions/poll-cycle.test.ts`.
- Dependencies: T06.
- Files: `src/functions/poll-cycle.ts`, `src/functions/poll-cycle.test.ts`.
- Scope: S.

### T08 - Open manual poll

- [x] Task: Entregar `/sondagem abrir`, snapshot transacional, mensagem V2 e reconciliacao.
- Acceptance: config/canais/roster invalidos bloqueiam; concorrencia cria um Poll/mensagem; falha vira `PUBLICATION_FAILED`; mencoes ficam no snapshot.
- Verify: `npx tsx --test src/functions/poll-opening.test.ts`, check/build e abertura manual.
- Dependencies: T07.
- Files: `src/functions/poll-opening.ts`, `src/functions/poll-opening.test.ts`, `src/discord/commands/poll.ts`.
- Scope: M.

### T09 - Submit availability

- [x] Task: Entregar botao, modal e sobrescrita da disponibilidade.
- Acceptance: somente snapshot responde antes de `closesAt`; datas invalidas sao rejeitadas; ultima resposta substitui a anterior; confirmacao e privada e progresso revela apenas contagem.
- Verify: `npx tsx --test src/functions/poll-response.test.ts`, teste manual de duas respostas.
- Dependencies: T08.
- Files: `src/functions/poll-response.ts`, `src/functions/poll-response.test.ts`, `src/discord/responders/buttons/poll-response.ts`, `src/discord/responders/modals/poll-response.ts`.
- Scope: M.

### Checkpoint C

- [ ] Feature 002 passa nos testes e checks manuais.
- [ ] Snapshot permanece imutavel.
- [ ] Concorrencia nao duplica Poll nem mensagem.
- [ ] Escolhas individuais permanecem privadas.

## Phase 3: Closing and Decision

### T10 - Migrate closing states

- [x] Task: Adicionar `CLOSING`, `AWAITING_ADMIN_DECISION`, lease, decisao e resultado persistidos.
- Acceptance: invariantes por estado estao representadas; `activeGuildId` permanece preenchido nos novos estados ativos e e limpo no terminal; lease e limpa ao sair de `CLOSING`.
- Verify: Prisma validate/migrate/generate e testes das transicoes ativas/terminais.
- Dependencies: T09.
- Files: `prisma/models/poll.prisma`, `prisma/migrations/*_add_poll_closing_and_decision/migration.sql`.
- Scope: S.

### T11 - Decide poll result

- [ ] Task: Implementar motor puro de adesao e candidatos.
- Acceptance: consenso unico e automatico; empate unanime retorna apenas 100%; sem unanimidade retorna todos os lideres; ausentes permanecem no denominador.
- Verify: `npx tsx --test src/functions/poll-decision.test.ts`.
- Dependencies: T10.
- Files: `src/functions/poll-decision.ts`, `src/functions/poll-decision.test.ts`.
- Scope: S.

### T12 - Close and publish result

- [ ] Task: Implementar claim, lease, fechamento, persistencia e publicacao idempotente.
- Acceptance: um processo ganha `OPEN -> CLOSING`; antecipado exige confirmacao; decisao precede Discord; falha nao reabre nem recalcula resultado persistido.
- Verify: `npx tsx --test src/functions/poll-closing.test.ts`.
- Dependencies: T11.
- Files: `src/functions/poll-closing.ts`, `src/functions/poll-closing.test.ts`, `src/discord/commands/poll.ts`.
- Scope: M.

### T13 - Add closing adapters and worker

- [ ] Task: Entregar confirmacao, select administrativo e fechamento automatico recuperavel.
- Acceptance: responders repetem `ManageGuild`; primeira escolha e final; worker roda no ready e a cada ate 60 s; ticks/falhas ficam isolados.
- Verify: testes de closing/scheduler, check/build e fechamento manual/automatico.
- Dependencies: T12.
- Files: `src/discord/responders/buttons/poll-closing.ts`, `src/discord/responders/selects/poll-decision.ts`, `src/functions/poll-scheduler.ts`, `src/functions/poll-scheduler.test.ts`, `src/discord/events/poll-scheduler.ts`.
- Scope: M.

### Checkpoint D

- [ ] Feature 003 passa nos testes e checks manuais.
- [ ] Fechamento manual e automatico compartilham o servico.
- [ ] Escolha administrativa e idempotente.
- [ ] Resultado nao revela escolhas individuais.

## Phase 4: Automatic Opening

### T14 - Migrate automatic schedule

- [ ] Task: Adicionar abertura agendada, `EXPIRED`, `expiredAt` e aviso bloqueado.
- Acceptance: `scheduledOpenAt` distingue origem; `expiredAt` e imutavel; `EXPIRED` e terminal; aviso pode ser deduplicado por ciclo.
- Verify: Prisma validate/migrate/generate e teste dos estados/indice ativo.
- Dependencies: T13.
- Files: `prisma/models/poll.prisma`, `prisma/migrations/*_add_automatic_poll_opening/migration.sql`.
- Scope: S.

### T15 - Calculate schedule window

- [ ] Task: Calcular `WAITING`/`DUE` e adaptar abertura para ciclo explicito.
- Acceptance: abertura inclusiva e fechamento exclusivo; catch-up somente antes do prazo; manual/automatico compartilham snapshot; offset e testado.
- Verify: `npx tsx --test src/functions/poll-schedule.test.ts src/functions/poll-opening.test.ts`.
- Dependencies: T14.
- Files: `src/functions/poll-schedule.ts`, `src/functions/poll-schedule.test.ts`, `src/functions/poll-opening.ts`, `src/functions/poll-opening.test.ts`.
- Scope: M.

### T16 - Open automatically

- [ ] Task: Ampliar worker para abertura, reconciliacao e aviso de decisao pendente.
- Acceptance: relê configuracao; nao abre ciclo expirado; aviso ocorre uma vez por cycleKey; multiplas instancias criam uma sondagem.
- Verify: `npx tsx --test src/functions/poll-scheduler.test.ts` e catch-up manual.
- Dependencies: T15.
- Files: `src/functions/poll-scheduler.ts`, `src/functions/poll-scheduler.test.ts`.
- Scope: S.

### Checkpoint E

- [ ] Feature 004 passa nos testes e checks manuais.
- [ ] Catch-up funciona antes de `closesAt`.
- [ ] Configuracao muda sem reinicio.
- [ ] Poll expirado ou bloqueio nao gera duplicata.

## Phase 5: Guild Scheduled Event

### T17 - Migrate event state

- [ ] Task: Adicionar estado, datas efetivas, IDs, lease, backoff e sync do evento.
- Acceptance: ID do evento e unico; data decidida/efetiva sao separadas; estados suportam retry, bloqueio e sucesso; invariantes sao validadas.
- Verify: Prisma validate/migrate/generate.
- Dependencies: T16.
- Files: `prisma/models/poll.prisma`, `prisma/migrations/*_add_discord_scheduled_event/migration.sql`.
- Scope: S.

### T18 - Create scheduled event

- [ ] Task: Implementar data efetiva, payload Voice, claim, reconciliacao e falhas.
- Acceptance: `selectedDate` nao muda; marcador evita duplicata; backoff e 1/5/15/60 min; `BLOCKED` revalida em uma hora; decisao final define `PENDING` atomicamente.
- Verify: `npx tsx --test src/functions/poll-event.test.ts src/functions/poll-closing.test.ts`.
- Dependencies: T17.
- Files: `src/functions/poll-event.ts`, `src/functions/poll-event.test.ts`, `src/functions/poll-closing.ts`, `src/functions/poll-closing.test.ts`.
- Scope: M.

### T19 - Process events in worker

- [ ] Task: Integrar evento entre fechamento e abertura e sincronizar o resultado.
- Acceptance: ordem e close/event/open; lease expirada retoma; `CREATED` nao recria; falha de uma guilda nao interrompe outras.
- Verify: `npx tsx --test src/functions/poll-scheduler.test.ts src/functions/poll-event.test.ts`.
- Dependencies: T18.
- Files: `src/functions/poll-scheduler.ts`, `src/functions/poll-scheduler.test.ts`.
- Scope: S.

### Checkpoint F

- [ ] Feature 005 passa nos testes e checks manuais.
- [ ] Um unico evento Voice e criado.
- [ ] Reagendamento aparece no resultado.
- [ ] Falhas e retries seguem a spec.

## Phase 6: Operations and Retention

### T20 - Migrate retention

- [ ] Task: Adicionar `purgeAfter`, indice e `MaintenanceJob`.
- Acceptance: `purgeAfter` e indexado; job persiste lease, parciais, tentativas e contadores; reinicio preserva estado.
- Verify: Prisma validate/migrate/generate.
- Dependencies: T19.
- Files: `prisma/models/poll.prisma`, `prisma/models/maintenance-job.prisma`, `prisma/migrations/*_add_poll_retention/migration.sql`.
- Scope: M.

### T21 - Calculate retention eligibility

- [ ] Task: Definir `purgeAfter` quando o ultimo requisito for sincronizado.
- Acceptance: `EXPIRED` usa `expiredAt`; CLOSED usa maior marco; ativos/BLOCKED/incompletos ficam nulos; calculo ocorre uma vez no ultimo commit.
- Verify: `npx tsx --test src/functions/poll-retention.test.ts src/functions/poll-event.test.ts`.
- Dependencies: T20.
- Files: `src/functions/poll-retention.ts`, `src/functions/poll-retention.test.ts`, `src/functions/poll-event.ts`, `src/functions/poll-scheduler.ts`.
- Scope: M.

### T22 - Run weekly cleanup

- [ ] Task: Implementar claim, lotes, continuacao parcial e integracao ao worker.
- Acceptance: lotes <=100 e execucao <=10 lotes; consulta somente `purgeAfter`; parciais preservam progresso; uma instancia executa; Discord nao e chamado.
- Verify: `npx tsx --test src/functions/poll-retention.test.ts src/functions/poll-scheduler.test.ts`.
- Dependencies: T21.
- Files: `src/functions/poll-retention.ts`, `src/functions/poll-retention.test.ts`, `src/functions/poll-scheduler.ts`, `src/functions/poll-scheduler.test.ts`.
- Scope: M.

### Checkpoint G

- [ ] Retencao de 90 dias esta correta.
- [ ] Limpeza semanal e recuperavel e limitada.
- [ ] Cascata remove respostas/participantes.
- [ ] Discord permanece intacto.

### T23 - Add `/sondagem status`

- [ ] Task: Entregar DTO sanitizado e painel administrativo somente leitura.
- Acceptance: exige `ManageGuild`; e efemero/V2; mostra config/poll/event/manutencao; nunca mostra `selectedDates`; nao dispara retry.
- Verify: `npx tsx --test src/functions/poll-status.test.ts`, teste manual do painel.
- Dependencies: T22.
- Files: `src/functions/poll-status.ts`, `src/functions/poll-status.test.ts`, `src/discord/commands/poll.ts`.
- Scope: M.

### T24 - Instrument core flows

- [ ] Task: Adicionar logs sanitizados a abertura, fechamento, decisao e evento.
- Acceptance: nomes seguem Feature 006; IDs/transicoes/duracao aparecem; escolhas/URLs privadas/payloads nao; erros usam codigos sanitizados.
- Verify: testes com fake logger nos servicos instrumentados.
- Dependencies: T23.
- Files: `src/functions/poll-logging.ts`, `src/functions/poll-logging.test.ts`, `src/functions/poll-opening.ts`, `src/functions/poll-closing.ts`, `src/functions/poll-event.ts`.
- Scope: M.

### T25 - Instrument worker and retention

- [ ] Task: Completar logs, isolamento e contagens do scheduler/manutencao.
- Acceptance: falha por guilda/poll/lote nao encerra tick; duracao/contagens sao registradas; manutencao nao loga participantes; ordem final e preservada.
- Verify: `npx tsx --test src/functions/poll-logging.test.ts src/functions/poll-retention.test.ts src/functions/poll-scheduler.test.ts`.
- Dependencies: T24.
- Files: `src/functions/poll-logging.test.ts`, `src/functions/poll-scheduler.ts`, `src/functions/poll-scheduler.test.ts`, `src/functions/poll-retention.ts`, `src/functions/poll-retention.test.ts`.
- Scope: M.

### T26 - Update project documentation

- [ ] Task: Atualizar documentacao para o schema, comandos, testes, worker e operacao finais.
- Acceptance: ERD corresponde ao Prisma; AGENTS lista comandos/fluxos reais; specs continuam referenciadas; nenhuma documentacao descreve modelos removidos.
- Verify: revisar diff, executar todos os testes focados, `npm run check`, `npm run build`.
- Dependencies: T25.
- Files: `docs/prisma-erd.md`, `AGENTS.md`.
- Scope: S.

### Checkpoint H: Complete

- [ ] Todas as seis migracoes aplicam sequencialmente em banco vazio.
- [ ] Todos os testes das seis features passam.
- [ ] `npm run check` passa.
- [ ] `npm run build` passa.
- [ ] Checks manuais das seis specs foram executados.
- [ ] Cliente Prisma foi apenas regenerado.
- [ ] Concorrencia nao duplica polls, resultados ou eventos.
- [ ] Mensagens e logs nao revelam escolhas individuais.
- [ ] Plano pronto para gate de implementacao final.
