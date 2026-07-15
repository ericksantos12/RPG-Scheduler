# Implementation Plan: RPG Scheduler

**Status:** Aprovado em 2026-07-14

## Overview

Implementar as seis features aprovadas em `docs/features/` por fatias verificaveis: configuracao e roster, sondagem manual, respostas, fechamento e decisao, abertura automatica, Guild Scheduled Event, diagnostico e retencao.

O trabalho preserva a arquitetura ESM e a autodeteccao da Constatic. Regras de dominio permanecem fora dos adapters Discord, efeitos externos sao precedidos por intencao persistida e todas as operacoes concorrentes usam constraints ou claims no PostgreSQL.

Nenhuma implementacao deve comecar antes da aprovacao deste plano e de `tasks/todo.md`.

## Approved Baseline Decisions

- Fixar `@constatic/base` em `0.1.1`; `baseVersion: 1.5.9` continua representando a versao do template.
- Adicionar `dotenv` como dependencia direta, pois `prisma.config.ts` o importa.
- Manter `@prisma/client` como dependencia direta na mesma versao do CLI Prisma; o cliente gerado localmente importa seu runtime.
- Remover os exemplos `ping`, `counter` e `remind` do bot final.
- Usar Node.js Test Runner por `tsx`, sem framework adicional.
- Usar `createCommand`, `createEvent` e `createResponder` de `#base`.
- Preferir wrappers de `@magicyan/discord`; usar builders diretos somente sem wrapper equivalente.
- Usar Components V2 sem `content` ou embeds na mesma mensagem.
- Usar `Date` e `Intl`, com `now` injetado, sem biblioteca de calendario.
- Adicionar `Poll.expiredAt` como instante terminal de ciclos expirados.
- Garantir uma unica sondagem ativa por guilda com `Poll.activeGuildId @unique`, sem SQL manual.
- Permitir migracao destrutiva da estrutura atual, pois nao ha dados reais a preservar.

## Architecture

### Layers

```text
Discord adapters
  commands / events / responders
              |
              v
Application services
  configuration / opening / responses / closing / events / retention
              |
              v
Pure domain functions
  validation / calendar / decision / backoff / status DTO
              |
              v
Prisma + PostgreSQL
  snapshots / states / leases / unique constraints / retention
```

### Concurrency

- `@@unique([guildId, cycleKey])` impede duplicata do mesmo ciclo.
- `Poll.activeGuildId` recebe o ID da guilda enquanto a sondagem estiver ativa e fica nulo em estados terminais.
- A constraint `@unique` em `activeGuildId` impede duas sondagens ativas e e gerada integralmente pelo Prisma CLI.
- Claims condicionais controlam fechamento, evento e manutencao.
- Leases persistidas permitem recuperacao depois de crash.
- Marcadores deterministas em mensagens e eventos permitem reconciliacao antes de repetir efeitos Discord.

Estados ativos finais do indice:

```text
PUBLISHING
PUBLICATION_FAILED
OPEN
CLOSING
AWAITING_ADMIN_DECISION
```

`CLOSED` e `EXPIRED` nao bloqueiam uma nova sondagem.

### Worker

Um unico `createEvent({ name: "clientReady" })` inicia o worker. A ordem final de cada tick e:

1. fechamentos e leases expiradas;
2. eventos pendentes ou recuperaveis;
3. aberturas devidas;
4. manutencao semanal elegivel.

Ticks nao se sobrepoem no mesmo processo. Constraints e claims continuam sendo a protecao entre processos.

### Testing

- Testes ficam proximos aos modulos em `src/functions/*.test.ts`.
- Tarefas comportamentais seguem red-green-refactor: primeiro um teste falhando, depois a implementacao minima e por fim refatoracao com a suite verde.
- Prisma e Discord usam fakes nos testes de unidade e servico.
- Constraints de concorrencia exigem verificacao em PostgreSQL de desenvolvimento.
- Cada tarefa executa seus testes focados; `npm run check` e `npm run build` sao obrigatorios em cada checkpoint.

## Migration Order

As migracoes sao gates sequenciais e nao devem ser paralelizadas nem comprimidas:

1. `configure_guild_and_roster`
2. `add_manual_poll_and_responses`
3. `add_poll_closing_and_decision`
4. `add_automatic_poll_opening`
5. `add_discord_scheduled_event`
6. `add_poll_retention`

Para cada migracao:

```bash
npx prisma validate -- --dev
npx prisma migrate dev --name <migration_name> -- --dev
npx prisma generate -- --dev
npm run check
```

Arquivos em `src/database/prisma/` sao somente gerados e nunca editados manualmente.

## Dependency Graph

```text
T00 -> T01 -> T02 -> T03 -> T04 -> T05
                              |
                              v
T06 -> T07 -> T08 -> T09
                    |
                    v
T10 -> T11 -> T12 -> T13
                    |
                    v
T14 -> T15 -> T16
              |
              v
T17 -> T18 -> T19
              |
              v
T20 -> T21 -> T22 -> T23 -> T24 -> T25 -> T26
```

As setas representam dependencias obrigatorias; a numeracao detalhada esta em `tasks/todo.md`.

## Phase 0: Reproducible Baseline

- T00 fixa dependencias diretas e reproduziveis.
- T01 remove os modulos de demonstracao autodetectados.

### Checkpoint A

- Instalacao, type-check e build passam.
- Nenhum comando de exemplo permanece registrado.

## Phase 1: Configuration and Roster

- T02 aplica a primeira migracao.
- T03 implementa validacao e estado pronta/incompleta.
- T04 entrega o painel paginado `/configurar`.
- T05 entrega edicoes por modal e substituicao atomica do roster.

### Checkpoint B

- Feature 001 funciona de ponta a ponta.
- Configuracao parcial permanece persistida, mas nunca pronta.
- Creators Constatic e wrappers V2 sao usados conforme a spec.

## Phase 2: Manual Poll and Responses

- T06 aplica o schema de snapshots, respostas e idempotencia.
- T07 implementa calendario e datas candidatas.
- T08 entrega abertura manual e reconciliacao.
- T09 entrega resposta e sobrescrita de disponibilidade.

### Checkpoint C

- Feature 002 funciona de ponta a ponta.
- Uma sondagem e uma mensagem existem por ciclo.
- Apenas participantes respondem e escolhas permanecem privadas.

## Phase 3: Closing and Decision

- T10 aplica estados, lease e decisao persistida.
- T11 implementa o motor puro de adesao.
- T12 implementa claim, fechamento e resultado.
- T13 entrega confirmacao, select administrativo e worker de fechamento.

### Checkpoint D

- Feature 003 funciona manual e automaticamente.
- Ausentes permanecem no denominador.
- Primeira escolha administrativa e definitiva.

## Phase 4: Automatic Opening

- T14 aplica agenda automatica, `EXPIRED`, `expiredAt` e aviso bloqueado.
- T15 calcula `WAITING`/`DUE` e compartilha o servico de abertura.
- T16 amplia o worker para catch-up e bloqueios.

### Checkpoint E

- Feature 004 abre no horario ou faz catch-up antes do prazo.
- Ciclos expirados nao publicam mensagens.
- Mudancas em `/configurar` sao observadas sem reinicio.

## Phase 5: Guild Scheduled Event

- T17 aplica os estados e campos do evento.
- T18 implementa data efetiva, payload, reconciliacao e backoff.
- T19 integra eventos entre fechamento e abertura no worker.

### Checkpoint F

- Feature 005 cria um unico evento Voice.
- Reagendamento preserva `selectedDate` e expõe a data efetiva.
- Falhas transitorias e permanentes seguem seus contratos.

## Phase 6: Operations and Retention

- T20 aplica `purgeAfter` e `MaintenanceJob`.
- T21 calcula elegibilidade de retencao.
- T22 executa limpeza semanal em lotes.
- T23 entrega `/sondagem status`.
- T24 instrumenta os fluxos principais.
- T25 instrumenta worker e manutencao.
- T26 atualiza documentacao e executa verificacao completa.

### Checkpoint G

- Feature 006 funciona de ponta a ponta.
- Somente fluxos resolvidos sao removidos depois de 90 dias.
- Mensagens e eventos Discord permanecem.
- Nenhuma resposta individual aparece em status ou logs.

## Parallelization

Pode ocorrer em paralelo somente depois de o contrato dependente estar aprovado e implementado:

- Apos T02: testes de validacao de configuracao e composicao visual inicial do painel.
- Apos T06: T07 e composicao visual da mensagem publica, sem integrar antes do contrato do ciclo.
- Apos T10: motor de decisao e componentes visuais de confirmacao/select.
- Apos T17: calculo da data efetiva, descricao do evento e classificacao de erros.
- Apos T20: DTO visual de status pode ser preparado, mas integrado somente depois da retencao.

Nao paralelizar:

- migracoes Prisma;
- alteracoes simultaneas em `prisma/models/poll.prisma`;
- alteracoes simultaneas em `src/functions/poll-scheduler.ts`;
- alteracoes simultaneas no registro unico `/sondagem`;
- renderizacao central da mensagem de resultado.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Migracao inicial destrutiva | High | Aplicar apenas no banco de desenvolvimento recriavel aprovado |
| Indice parcial nao representado pelo Prisma | High | SQL explicito versionado e teste de concorrencia no PostgreSQL |
| `activeGuildId` nao ser limpo em estado terminal | High | Testar cada transicao e limpar o campo na mesma transacao terminal |
| PostgreSQL e Discord nao compartilham transacao | High | Persistir intencao, usar marcador e reconciliar antes de repetir |
| Conversao local/UTC em mudanca de offset | High | Funcao unica com `Date`/`Intl`, `now` injetado e testes de offset |
| Crash em `CLOSING`, `CREATING` ou manutencao | High | Leases persistidas e retomada condicional |
| Mensagem antiga nao encontrada na reconciliacao | Medium | Buscar dentro da janela operacional e nunca criar sem estado persistido |
| Progresso publico sofrer edicao fora de ordem | Medium | Derivar contagem do banco apos commit; fechamento publica estado final |
| Evento `BLOCKED` ficar esquecido | Medium | Revalidacao horaria persistida e visibilidade no status/resultado |
| Botoes de polls removidos por retencao | Medium | Responder `Poll` ausente como expirado, sem erro interno |
| Logs vazarem escolhas ou secrets | High | DTOs sanitizados, fake logger e testes negativos |

## Verification Gates

Antes da implementacao:

- [ ] `tasks/plan.md` aprovado.
- [ ] `tasks/todo.md` aprovado.

Antes de concluir cada checkpoint:

- [ ] Testes focados passam.
- [ ] `npm run check` passa.
- [ ] `npm run build` passa.
- [ ] Mudancas manuais no cliente Prisma inexistem.

Antes da entrega final:

- [ ] Seis migracoes aplicam sequencialmente em banco vazio.
- [ ] Todos os testes passam com `npx tsx --test` e os arquivos explicitos.
- [ ] Checks manuais das seis specs foram executados.
- [ ] Concorrencia nao cria poll, resultado ou evento duplicado.
- [ ] Mensagens publicas e logs nao revelam escolhas individuais.
- [ ] `docs/prisma-erd.md` e `AGENTS.md` refletem a implementacao real.

## Open Questions

Nenhuma decisao funcional bloqueia o inicio. Ajustes descobertos durante a implementacao devem atualizar primeiro a feature correspondente e depois este plano.
