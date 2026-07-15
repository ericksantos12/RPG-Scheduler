# Spec: Feature 006 - Operacao e retencao

**Status:** Aprovada em 2026-07-14

## Objective

Manter o bot operavel depois da entrega do fluxo principal, oferecendo diagnostico administrativo sem expor respostas individuais e removendo do PostgreSQL sondagens completamente resolvidas ha mais de 90 dias.

Esta feature entrega:

- `/sondagem status` com o estado atual da guilda;
- logs estruturados para abertura, fechamento, decisao, evento e manutencao;
- limpeza semanal recuperavel e segura entre multiplas instancias;
- retencao indefinida de fluxos que ainda exigem acao ou reconciliacao;
- preservacao das mensagens e eventos existentes no Discord.

### User stories

1. Como responsavel pela mesa, quero consultar o estado da configuracao, sondagem e evento para diagnosticar problemas sem acessar o banco.
2. Como operador do bot, quero logs correlacionados por guilda e sondagem para investigar falhas.
3. Como administrador da infraestrutura, quero remover dados antigos para impedir crescimento indefinido do PostgreSQL.
4. Como participante, nao quero que minhas escolhas individuais aparecam no comando de status nem nos logs.
5. Como responsavel pela mesa, quero que estados bloqueados sejam preservados ate serem resolvidos.

### Scope

Incluido:

- comando efemero `/sondagem status`, restrito a `ManageGuild`;
- painel Components V2 de diagnostico;
- identificacao de configuracao incompleta;
- resumo da sondagem ativa e do evento;
- estado da ultima limpeza e proxima execucao esperada;
- contrato de logs estruturados e sanitizados;
- modelo persistido de job de manutencao com lease;
- limpeza uma vez por semana;
- retencao de 90 dias para sondagens elegiveis;
- exclusao em lotes com cascade para participantes e respostas;
- metricas basicas por contagem e duracao nos logs.

Nao incluido:

- dashboard web;
- integracao nova com servico de observabilidade;
- comando para visualizar respostas individuais;
- exportacao de historico;
- estatisticas de disponibilidade;
- exclusao de mensagens, eventos ou canais do Discord;
- alteracao ou reparo de estados pelo comando de status;
- limpeza de sondagens pendentes, bloqueadas ou sem resultado sincronizado.

## Product Decisions

- A retencao e fixa em 90 dias nesta versao.
- Uma limpeza bem-sucedida ocorre no maximo uma vez a cada sete dias.
- Reinicios nao reiniciam a contagem semanal.
- Multiplas instancias disputam uma lease no PostgreSQL; somente uma executa.
- A limpeza remove somente registros locais.
- Mensagens de sondagem, mensagens de resultado e Guild Scheduled Events permanecem no Discord.
- Sondagens nao resolvidas nunca recebem `purgeAfter`.
- `/sondagem status` exige `ManageGuild` e responde de forma efemera.
- O comando mostra contagens e estados, mas nunca datas selecionadas por participante.
- Logs podem usar o webhook opcional ja suportado pelo projeto, sem nova integracao.

## Status Command

### `/sondagem status`

O comando nao possui opcoes, existe somente em guildas e exige `ManageGuild` nos metadados e na execucao.

Ele responde com um painel efemero Components V2 criado preferencialmente com wrappers de `@magicyan/discord`.

O painel e somente leitura. Consultar status nao inicia retry, nao altera lease, nao fecha, nao abre e nao cria evento.

### Secao de configuracao

Mostrar:

- estado `Pronta` ou `Incompleta`;
- canais de sondagem, resultado e evento;
- dia e horario de abertura;
- dia e horario de fechamento;
- timezone;
- horario e duracao do evento;
- quantidade de membros no roster;
- lista de campos pendentes ou recursos Discord invalidos.

### Secao da sondagem ativa

Quando existir uma sondagem ativa, mostrar:

- `pollId` abreviado;
- status;
- link da mensagem de sondagem, quando disponivel;
- abertura agendada e publicacao real;
- prazo;
- quantidade de respostas sobre participantes;
- quantidade de datas candidatas;
- link do resultado, quando disponivel;
- motivo e candidatos da decisao administrativa pendente, sem respostas individuais.

Estados considerados ativos:

- `PUBLISHING`;
- `PUBLICATION_FAILED`;
- `OPEN`;
- `CLOSING`;
- `AWAITING_ADMIN_DECISION`.

Quando nao houver sondagem ativa, mostrar a proxima abertura calculada e o ultimo ciclo terminal da guilda, se existir.

### Secao do evento

Para a sondagem relevante mais recente, mostrar:

- `Nao aplicavel`, `PENDING`, `CREATING`, `FAILED_RETRYABLE`, `BLOCKED` ou `CREATED`;
- data decidida e data efetiva, se diferentes;
- proxima tentativa ou revalidacao;
- codigo de erro sanitizado;
- canal e link do evento criado.

O painel nao mostra stack trace, payload da API nem descricao completa do evento.

### Secao de manutencao

Mostrar:

- ultima limpeza concluida;
- proxima limpeza elegivel;
- status da ultima tentativa;
- quantidade removida na ultima execucao;
- mensagem sanitizada quando a ultima execucao falhou.

Ausencia do registro de manutencao significa `Ainda nao executada`.

## Logging Contract

Logs usam eventos nomeados e campos estruturados sempre que o logger permitir.

Eventos minimos:

```text
poll.opening.started
poll.opening.succeeded
poll.opening.failed
poll.closing.started
poll.closing.succeeded
poll.closing.failed
poll.decision.required
poll.decision.completed
poll.event.started
poll.event.succeeded
poll.event.retryable_failed
poll.event.blocked
poll.scheduler.tick_failed
poll.cleanup.started
poll.cleanup.succeeded
poll.cleanup.failed
```

Campos permitidos conforme o evento:

- `guildId`;
- `pollId`;
- `cycleKey`;
- status anterior e seguinte;
- tentativa;
- codigo de erro sanitizado;
- duracao em milissegundos;
- quantidade de registros ou participantes;
- `scheduledEventId` depois de criado.

Nunca registrar:

- token do bot;
- `DATABASE_URL` ou webhook completo;
- dias ou datas selecionados por um usuario especifico;
- payload completo de interactions;
- stack trace em mensagem publica;
- descricao do evento contendo mencoes do roster.

Erros inesperados podem incluir stack trace somente no logger interno, desde que secrets e payloads sejam sanitizados antes do envio a qualquer webhook.

## Retention Eligibility

`Poll.purgeAfter` e a unica fonte para a query de limpeza. O campo permanece nulo ate o fluxo estar completamente resolvido.

### Elegivel

Uma sondagem recebe `purgeAfter = resolvedAt + 90 dias` quando:

- status `EXPIRED`, usando a data em que a tentativa foi expirada; ou
- status `CLOSED`, resultado publicado e sincronizado, evento `CREATED` e mensagem final sincronizada.

Para `CLOSED`, `resolvedAt` e o maior instante entre:

- `decidedAt`;
- `eventCreatedAt`;
- `eventResultSyncedAt`;
- `resultPublishedAt`.

### Nao elegivel

`purgeAfter` permanece nulo para:

- qualquer estado ativo;
- `AWAITING_ADMIN_DECISION`;
- resultado sem `resultMessageId`;
- evento `PENDING`, `CREATING`, `FAILED_RETRYABLE` ou `BLOCKED`;
- evento criado cuja mensagem de resultado ainda nao foi sincronizada;
- qualquer combinacao que viole invariantes das Features 002 a 005.

Se um fluxo pendente for resolvido posteriormente, o servico que o conclui calcula `purgeAfter` na mesma transacao do estado terminal.

## Weekly Cleanup

### Scheduling

O worker unificado verifica se o job `poll-retention` esta elegivel depois de processar fechamentos, eventos e aberturas.

Uma execucao e devida quando:

- nunca houve conclusao; ou
- `lastCompletedAt + 7 dias <= now`; ou
- a tentativa anterior falhou e `nextAttemptAt <= now`.

A verificacao pode ocorrer a cada tick, mas uma limpeza bem-sucedida nao ocorre mais de uma vez em sete dias.

### Claim

O worker cria ou atualiza condicionalmente `MaintenanceJob`:

- `name: poll-retention`;
- `status: RUNNING`;
- `leaseUntil` com prazo curto;
- `lastStartedAt`;
- contador de tentativa.

Outra instancia somente assume quando a lease expira. Reiniciar o bot nao remove a lease nem altera `lastCompletedAt`.

### Deletion

O job seleciona apenas `Poll` com `purgeAfter <= now`.

- processar em lotes de ate 100 IDs;
- excluir cada lote em transacao curta;
- usar cascade para `PollParticipant` e `PollResponse`;
- nao chamar a API Discord;
- acumular a quantidade removida;
- parar depois de 10 lotes por execucao para limitar impacto;
- se ainda houver registros, marcar a execucao como parcial e agendar continuacao sem esperar sete dias.

Mensagens e eventos permanecem. Seus botoes ja devem estar removidos ou desabilitados pelos fluxos de fechamento.

### Success and failure

Quando nao restarem registros elegiveis:

- definir `status: SUCCEEDED`;
- preencher `lastCompletedAt`;
- persistir em `lastDeletedCount` o total acumulado em todas as continuacoes;
- zerar `currentDeletedCount`;
- limpar lease, erro e proxima tentativa.

Quando o limite de 10 lotes for atingido e ainda houver registros:

- definir `status: PARTIAL`;
- somar as exclusoes em `currentDeletedCount`;
- manter `lastCompletedAt` inalterado;
- definir `nextAttemptAt` para o proximo tick elegivel;
- limpar a lease.

Na falha:

- definir `status: FAILED`;
- persistir codigo sanitizado;
- definir `nextAttemptAt` para uma hora depois;
- limpar a lease;
- preservar lotes ja confirmados;
- tentar novamente sem bloquear o worker principal.

## Data Model

### Campo adicionado a `Poll`

| Campo | Tipo | Regra |
|---|---|---|
| `purgeAfter` | DateTime? | Nulo ate o fluxo estar completamente resolvido |

Indice recomendado: `@@index([purgeAfter])`.

### `MaintenanceJobStatus`

Novo enum:

- `IDLE`;
- `RUNNING`;
- `PARTIAL`;
- `SUCCEEDED`;
- `FAILED`.

### `MaintenanceJob`

| Campo | Tipo | Regra |
|---|---|---|
| `name` | String | PK; usa `poll-retention` |
| `status` | MaintenanceJobStatus | Estado atual |
| `leaseUntil` | DateTime? | Claim entre instancias |
| `lastStartedAt` | DateTime? | Inicio da ultima tentativa |
| `lastCompletedAt` | DateTime? | Ultimo sucesso completo |
| `nextAttemptAt` | DateTime? | Retry depois de falha ou continuacao |
| `attemptCount` | Int | Default 0 |
| `lastDeletedCount` | Int | Default 0 |
| `currentDeletedCount` | Int | Default 0; acumulado do ciclo em andamento |
| `lastErrorCode` | String? | Codigo sanitizado |
| `createdAt` | DateTime | Default `now()` |
| `updatedAt` | DateTime | `@updatedAt` |

O modelo e global, nao relacionado a uma guilda.

## Tech Stack

- Node.js 20.12 ou superior.
- TypeScript 5.9 em ESM.
- `@constatic/base` 1.5.9 para comando e worker autodetectados.
- `@magicyan/discord` 1.7.3 para o painel Components V2.
- `discord.js` 14.26.2 para permissoes e links.
- Prisma 6.14 com PostgreSQL.
- Logger disponibilizado pela base existente; sem nova integracao.

## Commands

Ambiente de desenvolvimento:

```bash
npm run dev:dev
```

Validar e migrar o schema:

```bash
npx prisma validate -- --dev
npx prisma migrate dev --name add_poll_retention -- --dev
npx prisma generate -- --dev
```

Executar os testes desta feature:

```bash
npx tsx --test src/functions/poll-status.test.ts src/functions/poll-retention.test.ts src/functions/poll-scheduler.test.ts
```

Verificar tipos e build:

```bash
npm run check
npm run build
```

## Project Structure

```text
prisma/models/
  poll.prisma                           -> purgeAfter e indice
  maintenance-job.prisma               -> lease e historico da limpeza
prisma/migrations/                     -> migracao de retencao
src/discord/commands/
  poll.ts                               -> adiciona /sondagem status
src/functions/
  poll-status.ts                        -> monta diagnostico sem respostas individuais
  poll-status.test.ts                   -> testes do status
  poll-retention.ts                     -> elegibilidade, claim e exclusao em lotes
  poll-retention.test.ts                -> testes de retencao
  poll-scheduler.ts                     -> agenda manutencao depois do fluxo principal
  poll-scheduler.test.ts                -> ordem e isolamento do job
docs/features/
  006-operacao-e-retencao.md            -> esta especificacao
```

Os nomes exatos podem ser ajustados no plano sem alterar os contratos funcionais.

## Code Style

O comando transforma dados persistidos em um DTO sanitizado antes de montar componentes Discord.

```ts
type PollStatusSummary = {
    status: string;
    responseCount: number;
    participantCount: number;
    eventStatus?: string;
    errorCode?: string;
};

createCommand({
    name: "sondagem",
    description: "Gerencia as sondagens da mesa",
    async run(interaction) {
        const summary = await getPollStatusSummary(interaction.guildId);
        await interaction.reply(createPollStatusPanel(summary));
    },
});
```

O trecho e conceitual; a implementacao deve preservar `/sondagem abrir`, `/sondagem fechar` e adicionar o subcomando `status` no mesmo registro de comando.

Convencoes:

- comandos usam `createCommand` de `#base`;
- componentes preferem wrappers de `@magicyan/discord`;
- codigo e identificadores em ingles; mensagens Discord em portugues;
- quatro espacos e ponto e virgula;
- imports ESM locais com extensao `.js`;
- DTO de status nao contem `selectedDates` por usuario;
- exclusoes em lotes e transacoes curtas;
- `now` injetado em retencao e testes;
- logs estruturados e sanitizados.

## Testing Strategy

Os testes usam fakes de Prisma, Discord, logger e relogio.

### Status

- usuario sem `ManageGuild` e rejeitado;
- resposta e efemera e Components V2;
- configuracao incompleta lista pendencias;
- sondagem ativa mostra links, prazo e contagens;
- decisao pendente mostra candidatos sem escolhas individuais;
- evento falho mostra apenas codigo sanitizado e proxima tentativa;
- ausencia de sondagem mostra proxima abertura e ultimo ciclo;
- status nao altera banco nem dispara retry.

### Elegibilidade

- `EXPIRED` recebe retencao de 90 dias;
- `CLOSED` completamente sincronizado recebe retencao de 90 dias apos o ultimo marco;
- estados ativos e decisao pendente permanecem sem `purgeAfter`;
- evento pendente, falho ou bloqueado impede limpeza;
- resultado ou evento nao sincronizado impede limpeza;
- resolver posteriormente calcula `purgeAfter` uma unica vez.

### Job semanal

- primeira execucao e elegivel;
- sucesso recente impede nova limpeza por sete dias;
- exatamente sete dias permite nova execucao;
- somente uma instancia obtem a lease;
- lease expirada permite retomada;
- falha agenda retry para uma hora;
- exclusao usa lotes de 100 e no maximo 10 lotes;
- continuacao parcial acumula contagem, nao altera `lastCompletedAt` e nao espera sete dias;
- cascade remove participantes e respostas;
- nenhuma API Discord e chamada.

### Logging

- eventos principais incluem `guildId` e `pollId` quando aplicavel;
- selecoes individuais nunca aparecem;
- erros persistidos e publicados sao sanitizados;
- falha de uma guilda ou lote nao interrompe o worker inteiro.

### Manual integration check

1. Executar `/sondagem status` com e sem `ManageGuild`.
2. Conferir configuracao, sondagem, decisao, evento e manutencao no painel.
3. Criar registros terminais com `purgeAfter` vencido e executar o job.
4. Confirmar exclusao local em cascade e preservacao das mensagens/eventos Discord.
5. Simular duas instancias e confirmar um unico claim.
6. Simular falha parcial e confirmar retry sem repetir lotes confirmados.
7. Inspecionar logs e confirmar ausencia de respostas individuais e secrets.

## Boundaries

### Always do

- Exigir `ManageGuild` e resposta efemera em `/sondagem status`.
- Manter o comando de status somente leitura.
- Usar `purgeAfter` como unica fonte de elegibilidade.
- Preservar estados pendentes ou bloqueados.
- Excluir em lotes curtos e com lease persistida.
- Preservar mensagens e eventos Discord.
- Sanitizar logs, erros persistidos e mensagens administrativas.
- Preferir creators da Constatic e wrappers de `@magicyan/discord`.
- Executar testes, `npm run check` e `npm run build` antes de concluir.

### Ask first

- Alterar retencao de 90 dias ou frequencia semanal.
- Excluir qualquer recurso no Discord.
- Expor respostas ou selecoes individuais.
- Adicionar integracao de observabilidade, metricas ou tracing.
- Permitir que status altere ou recupere estados.
- Remover um fluxo ainda nao completamente sincronizado.

### Never do

- Derivar elegibilidade apenas de `createdAt` ou `status` sem `purgeAfter`.
- Excluir `AWAITING_ADMIN_DECISION`, `BLOCKED` ou retry pendente.
- Registrar tokens, URLs privadas ou selecoes individuais.
- Publicar stack trace no Discord.
- Executar limpeza completa em uma unica transacao sem limite.
- Apagar mensagens ou eventos durante a limpeza.
- Editar manualmente `src/database/prisma/`.

## Success Criteria

- `/sondagem status` apresenta diagnostico efemero e sanitizado para `ManageGuild`.
- Configuracao, sondagem, decisao, evento e manutencao aparecem no painel.
- Nenhuma resposta individual e exposta no Discord ou logs.
- Somente fluxos completamente resolvidos recebem `purgeAfter`.
- Retencao e de 90 dias apos o ultimo marco de resolucao.
- Limpeza bem-sucedida ocorre no maximo uma vez por semana.
- Reinicios e multiplas instancias nao duplicam o job.
- Exclusao ocorre em lotes e remove participantes/respostas por cascade.
- Mensagens e eventos Discord permanecem intactos.
- Falhas sao registradas, isoladas e repetidas sem bloquear o worker.
- Os testes automatizados especificados passam.
- `npx prisma validate -- --dev`, `npm run check` e `npm run build` passam.

## Open Questions

Nenhuma questao funcional bloqueia esta feature.

Dashboards, exportacoes, historico estatistico e integracoes externas permanecem fora do escopo desta versao.
