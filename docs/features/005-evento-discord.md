# Spec: Feature 005 - Guild Scheduled Event

**Status:** Aprovada em 2026-07-14

## Objective

Criar automaticamente um Discord Guild Scheduled Event no canal de voz configurado assim que uma sondagem possuir uma decisao final, mantendo idempotencia entre PostgreSQL e Discord e tornando falhas visiveis na mensagem de resultado.

O evento usa a data escolhida, horario, duracao, timezone e canal do snapshot. Se o horario decidido ja tiver passado, a decisao historica permanece intacta e o evento e movido para a primeira ocorrencia semanal futura do mesmo dia.

### User stories

1. Como participante, quero um evento oficial no Discord para receber a experiencia nativa de agendamento da guilda.
2. Como responsavel pela mesa, quero que o evento seja criado tanto para consenso automatico quanto para escolha administrativa.
3. Como responsavel pela mesa, quero ver no resultado se o evento esta pendente, criado, reagendado ou com falha.
4. Como responsavel pela mesa, quero que retries e reinicios nao criem eventos duplicados.
5. Como jogador do snapshot, quero que o roster apareca na descricao do evento.

### Scope

Incluido:

- criacao automatica de evento do tipo Voice;
- nome fixo `Sessão de RPG`;
- descricao com roster, resultado e marcador tecnico do `pollId`;
- calculo de inicio e fim no timezone do snapshot;
- reagendamento semanal quando o horario escolhido ja passou;
- persistencia separada da data decidida e da data efetiva do evento;
- claim com lease para criacao concorrente;
- reconciliacao de evento existente antes de criar;
- retries com backoff para falhas transitorias;
- estado bloqueado para falhas permanentes;
- atualizacao idempotente da mensagem de resultado;
- retomada pelo worker apos reinicio.

Nao incluido:

- evento externo ou Stage Channel;
- nome e descricao configuraveis;
- edicao ou cancelamento de evento depois de criado;
- sincronizacao bidirecional de alteracoes feitas manualmente no Discord;
- lembretes por DM;
- criacao de evento para `Poll` sem decisao final ou com status `EXPIRED`.

## Product Decisions

- Todo `Poll` `CLOSED` com `selectedDate` deve tentar criar um evento.
- O evento e do tipo Voice e usa `eventVoiceChannelId` do snapshot.
- O nome e sempre `Sessão de RPG`.
- A descricao inclui as mencoes dos participantes do snapshot.
- Mencoes na descricao nao garantem notificacao adicional do Discord.
- `selectedDate` nunca e alterada pela criacao do evento.
- Se a data e horario decididos estiverem no passado, somam-se periodos de sete dias ate obter a primeira ocorrencia estritamente futura.
- A data efetiva e persistida separadamente em `eventScheduledDate`.
- A mensagem de resultado informa explicitamente quando houve reagendamento.
- Falhas transitorias sao repetidas automaticamente com backoff.
- Falhas permanentes aparecem no resultado e nao alteram a decisao da sondagem.
- O worker processa fechamentos, eventos e aberturas, nessa ordem.

## Event Trigger Contract

### Decisao automatica

Ao persistir uma decisao `UNANIMOUS`, o servico de fechamento:

1. define o `Poll` como `CLOSED`;
2. preenche `selectedDate` e `decidedAt`;
3. define `eventStatus` como `PENDING` na mesma transacao;
4. publica o resultado;
5. solicita o processamento do evento sem bloquear a consistencia do fechamento.

### Decisao administrativa

A transacao que aceita a primeira escolha administrativa tambem define `eventStatus: PENDING`. Interacoes concorrentes que perderem a transacao nao iniciam outra criacao.

### Worker

O worker unificado passa a executar:

1. fechamentos vencidos e recuperacoes;
2. eventos `PENDING`, `FAILED_RETRYABLE` ou `CREATING` com lease expirada;
3. aberturas devidas.

Eventos com `nextEventAttemptAt > now` aguardam o proximo tick elegivel. Uma falha em um evento nao impede os demais fechamentos, eventos ou aberturas.

## Date Calculation

O calculo recebe:

- `selectedDate` local em `YYYY-MM-DD`;
- `eventHour` e `eventMinute` do snapshot;
- `eventDurationMinutes`;
- `timezone`;
- `now` injetado.

Passos:

1. Converter `selectedDate` e horario local para um instante UTC com `Date` e `Intl`.
2. Se o inicio for estritamente posterior a `now`, manter a data decidida.
3. Se o inicio for igual ou anterior a `now`, adicionar sete dias locais repetidamente.
4. Parar na primeira ocorrencia cujo instante de inicio seja futuro.
5. Definir o fim somando `eventDurationMinutes` ao instante de inicio.
6. Persistir data local efetiva, inicio e fim antes da chamada de criacao ao Discord.

Adicionar dias ocorre no calendario local antes da conversao final para UTC. Isso preserva o horario configurado quando houver mudanca de offset entre a decisao e a ocorrencia futura.

Exemplo:

```text
selectedDate:       2026-07-15
eventTime:          20:00 America/Sao_Paulo
decision processed: 2026-07-16
eventScheduledDate: 2026-07-22
```

A mensagem final continua registrando que a data decidida foi 15/07 e informa que o evento foi reagendado para 22/07.

## Event Payload

O evento usa:

- `name`: `Sessão de RPG`;
- `entityType`: Voice;
- `channel`: `eventVoiceChannelId` do snapshot;
- `privacyLevel`: GuildOnly;
- `scheduledStartTime`: `eventScheduledStartAt`;
- `scheduledEndTime`: `eventScheduledEndAt`;
- `description`: resumo, roster e marcador deterministico.

Formato conceitual da descricao:

```text
Sessão definida pela sondagem semanal.
Participantes: <@user1> <@user2> <@user3>
RPG Scheduler Poll: pollId
```

A descricao deve respeitar o limite da API. Com o roster maximo de 25 membros, se o texto exceder o limite, o resumo e reduzido antes de remover participantes. O marcador `RPG Scheduler Poll: pollId` nunca pode ser removido.

## Validation

Antes de criar, o servico valida:

- `Poll.status === CLOSED`;
- `selectedDate`, timezone, horario e duracao presentes;
- snapshot com 1 a 25 participantes;
- guilda ainda acessivel pelo bot;
- `eventVoiceChannelId` ainda existe, pertence a guilda e e Voice Channel;
- bot possui permissoes necessarias para gerenciar eventos;
- inicio e fim resultam em instantes validos e `fim > inicio`.

O servico nao substitui o canal do snapshot por uma configuracao atual diferente.

## Idempotency and Reconciliation

### Claim

Uma atualizacao condicional aceita:

- `PENDING`;
- `FAILED_RETRYABLE` com `nextEventAttemptAt <= now`;
- `CREATING` com `eventCreationLeaseUntil <= now`.

O processo vencedor define:

- `eventStatus: CREATING`;
- `eventCreationLeaseUntil`;
- `eventLastAttemptAt`;
- datas efetivas do evento.

Somente o vencedor consulta ou cria no Discord.

### Reconciliacao antes de criar

Antes de chamar `guild.scheduledEvents.create`, o servico lista eventos relevantes da guilda e procura a descricao com o marcador exato `RPG Scheduler Poll: <pollId>`.

- Se encontrar exatamente um evento, persiste seu ID e URL e conclui como `CREATED`.
- Se encontrar mais de um, persiste o primeiro evento valido, marca a anomalia nos logs e nao cria outro.
- Se nao encontrar, cria o evento.

Essa busca ocorre em toda retomada de `CREATING` e depois de erros de timeout ou resposta desconhecida.

### Sucesso

Depois da resposta do Discord:

- persistir `scheduledEventId`;
- persistir `scheduledEventUrl`;
- definir `eventStatus: CREATED`;
- definir `eventCreatedAt`;
- limpar lease, erro e proxima tentativa;
- atualizar a mensagem de resultado.

Se o processo falhar depois de o Discord criar o evento e antes do commit, a proxima execucao encontra o marcador e conclui sem duplicar.

## Failure Handling

### Falhas transitorias

Erros de rede, timeout, rate limit e indisponibilidade do Discord resultam em `FAILED_RETRYABLE`.

Backoff por tentativa:

1. 1 minuto;
2. 5 minutos;
3. 15 minutos;
4. 60 minutos nas tentativas seguintes.

O estado persiste:

- quantidade de tentativas;
- codigo de erro sanitizado;
- `nextEventAttemptAt`;
- instante da ultima tentativa.

### Falhas permanentes

Canal ausente ou de tipo incorreto, guilda inacessivel, snapshot invalido ou permissao ausente resultam em `BLOCKED`.

`BLOCKED` nao faz retry a cada minuto. O worker revalida as pre-condicoes no maximo uma vez por hora, permitindo recuperacao quando uma permissao for restaurada. A mensagem de resultado mostra uma orientacao acionavel, como restaurar permissao ou criar o evento manualmente. Reiniciar o bot nao limpa o estado nem antecipa a proxima verificacao persistida.

Detalhes internos, stack traces, tokens e payloads completos nao aparecem no Discord.

## Result Message Updates

A mensagem de resultado da Feature 003 e a fonte visual do estado.

### `PENDING` ou `CREATING`

Mostrar `Evento Discord: criando...`.

### `FAILED_RETRYABLE`

Mostrar:

- `Evento Discord: tentativa pendente`;
- proxima tentativa em formato relativo;
- mensagem curta sem detalhes internos.

A mensagem e atualizada somente quando o estado ou a proxima tentativa mudar, nao a cada tick.

### `BLOCKED`

Mostrar `Evento Discord: acao administrativa necessaria` e o motivo sanitizado.

### `CREATED`

Mostrar:

- link do evento;
- data e horario efetivos;
- duracao;
- canal de voz;
- aviso de reagendamento quando `eventScheduledDate !== selectedDate`.

Falha ao editar a mensagem nao reverte o evento. O worker tenta reconciliar a visualizacao em ticks posteriores usando `resultMessageId`.

## Data Model

### `PollEventStatus`

Novo enum:

- `PENDING`;
- `CREATING`;
- `FAILED_RETRYABLE`;
- `BLOCKED`;
- `CREATED`.

### Campos adicionados a `Poll`

| Campo | Tipo | Regra |
|---|---|---|
| `eventStatus` | PollEventStatus? | Nulo antes da decisao; `PENDING` ao decidir |
| `eventScheduledDate` | String? | Data local efetiva em `YYYY-MM-DD` |
| `eventScheduledStartAt` | DateTime? | Inicio efetivo em UTC |
| `eventScheduledEndAt` | DateTime? | Fim efetivo em UTC |
| `scheduledEventId` | String? | ID unico do evento Discord |
| `scheduledEventUrl` | String? | URL do evento |
| `eventAttemptCount` | Int | Default 0 |
| `eventLastAttemptAt` | DateTime? | Ultima tentativa |
| `nextEventAttemptAt` | DateTime? | Controle de backoff |
| `eventCreationLeaseUntil` | DateTime? | Recuperacao de `CREATING` |
| `eventLastErrorCode` | String? | Codigo sanitizado, sem payload sensivel |
| `eventCreatedAt` | DateTime? | Conclusao persistida |
| `eventResultSyncedAt` | DateTime? | Ultima sincronizacao da mensagem de resultado |

Constraints e invariantes:

- `scheduledEventId` e unico quando presente;
- `CREATED` exige ID, URL, datas efetivas e `eventCreatedAt`;
- `CREATING` exige lease valida durante o processamento;
- `FAILED_RETRYABLE` exige `nextEventAttemptAt`;
- `BLOCKED` usa `nextEventAttemptAt` apenas para revalidacao horaria das pre-condicoes;
- `eventScheduledDate` pode diferir de `selectedDate`, que permanece imutavel.

## Tech Stack

- Node.js 20.12 ou superior.
- TypeScript 5.9 em ESM.
- `@constatic/base` 1.5.9 para evento e fluxos Discord autodetectados.
- `discord.js` 14.26.2 para Guild Scheduled Events.
- `@magicyan/discord` 1.7.3 para atualizar a mensagem Components V2.
- Prisma 6.14 com PostgreSQL.
- `Date` e `Intl` para datas e timezone.

## Commands

Ambiente de desenvolvimento:

```bash
npm run dev:dev
```

Validar e migrar o schema:

```bash
npx prisma validate -- --dev
npx prisma migrate dev --name add_discord_scheduled_event -- --dev
npx prisma generate -- --dev
```

Executar os testes desta feature:

```bash
npx tsx --test src/functions/poll-event.test.ts src/functions/poll-scheduler.test.ts
```

Verificar tipos e build:

```bash
npm run check
npm run build
```

## Project Structure

```text
prisma/models/
  poll.prisma                           -> estado e identificadores do evento
prisma/migrations/                     -> migracao do Guild Scheduled Event
src/functions/
  poll-event.ts                         -> data, payload, claim, reconciliacao e retries
  poll-event.test.ts                    -> testes do fluxo de evento
  poll-closing.ts                       -> define PENDING ao concluir a decisao
  poll-scheduler.ts                     -> processa eventos entre fechamento e abertura
  poll-scheduler.test.ts                -> ordem e recuperacao do worker
docs/features/
  005-evento-discord.md                 -> esta especificacao
```

Os nomes exatos podem ser ajustados no plano sem alterar os contratos funcionais.

## Code Style

O payload Discord e construido somente depois de a decisao, a data efetiva e o claim serem validados.

```ts
const event = await guild.scheduledEvents.create({
    name: "Sessão de RPG",
    description: createScheduledEventDescription(poll),
    channel: poll.eventVoiceChannelId,
    entityType: GuildScheduledEventEntityType.Voice,
    privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
    scheduledStartTime: poll.eventScheduledStartAt,
    scheduledEndTime: poll.eventScheduledEndAt,
});
```

Convencoes:

- codigo e identificadores em ingles; mensagens Discord em portugues;
- quatro espacos e ponto e virgula;
- imports ESM locais com extensao `.js`;
- `now` injetado no calculo e nos testes;
- marcador do `pollId` sempre presente na descricao;
- efeitos Discord fora de transacoes longas;
- erros classificados em transitorios ou permanentes;
- nenhuma resposta individual aparece na descricao ou nos logs.

## Testing Strategy

Os testes usam cliente Discord, Prisma e relogio falsos.

### Datas

- data e horario futuros permanecem inalterados;
- horario igual a `now` move para a semana seguinte;
- horario passado soma sete dias;
- atraso superior a uma semana soma quantos periodos forem necessarios;
- mudanca de offset preserva o horario local configurado;
- fim corresponde exatamente a duracao configurada;
- `selectedDate` nunca e alterada.

### Criacao e idempotencia

- consenso automatico define `PENDING`;
- escolha administrativa define `PENDING` uma unica vez;
- apenas um claim concorrente entra em `CREATING`;
- evento com marcador existente e reconciliado sem nova criacao;
- timeout depois da criacao e recuperado pelo marcador;
- duas instancias resultam em um unico `scheduledEventId`;
- `CREATED` nao chama novamente a API.

### Falhas

- erro transitorio segue backoff de 1, 5, 15 e 60 minutos;
- tentativa antes de `nextEventAttemptAt` e ignorada;
- lease expirada permite retomada;
- canal inexistente, tipo incorreto ou permissao ausente gera `BLOCKED`;
- `BLOCKED` nao e revalidado antes de uma hora e recupera quando a pre-condicao volta a ser valida;
- erro de uma guilda nao interrompe outros eventos ou o worker;
- stack trace e payload sensivel nao sao persistidos nem publicados.

### Mensagens e descricao

- descricao contem todos os participantes e o marcador do `pollId`;
- descricao permanece dentro do limite da API;
- resultado mostra estado pendente, retry, bloqueado e criado;
- resultado mostra data original e efetiva quando houver reagendamento;
- link, canal e duracao correspondem ao evento persistido;
- falha ao editar resultado nao altera `CREATED` e pode ser reconciliada.

### Manual integration check

1. Fechar uma sondagem com data futura e confirmar evento no canal de voz.
2. Confirmar nome, roster, inicio, fim e link no resultado.
3. Processar uma decisao com horario passado e confirmar reagendamento semanal visivel.
4. Reiniciar entre a criacao Discord e a persistencia e confirmar ausencia de duplicata.
5. Remover permissao do bot e confirmar estado `BLOCKED` no resultado.
6. Simular falha transitoria e conferir proxima tentativa sem mensagens duplicadas.
7. Confirmar ordem fechamento, evento e abertura no mesmo tick.

## Boundaries

### Always do

- Criar evento somente para `Poll` `CLOSED` com decisao final.
- Usar canal, timezone, horario e duracao do snapshot.
- Manter `selectedDate` imutavel e persistir a data efetiva separadamente.
- Reconciliar pelo marcador antes de criar ou repetir.
- Fazer claim com lease e backoff persistidos.
- Atualizar o resultado sem reverter a decisao em caso de falha.
- Incluir o roster e o marcador na descricao.
- Processar eventos antes de novas aberturas.
- Executar testes, `npm run check` e `npm run build` antes de concluir.

### Ask first

- Alterar nome ou descricao do evento.
- Usar canal atual em vez do snapshot.
- Alterar ou cancelar evento depois de criado.
- Criar evento externo ou de Stage Channel.
- Remover participantes da descricao.
- Adicionar dependencia de calendario, fila ou retry.

### Never do

- Alterar `selectedDate` para esconder um reagendamento.
- Criar evento para sondagem sem decisao ou `EXPIRED`.
- Criar antes de reconciliar eventos existentes.
- Fazer retry de `BLOCKED` a cada minuto.
- Criar evento duplicado apos timeout desconhecido.
- Expor respostas individuais, tokens ou payloads sensiveis.
- Editar manualmente `src/database/prisma/`.

## Success Criteria

- Toda decisao final define `eventStatus: PENDING` atomicamente.
- O worker cria um evento Voice no canal do snapshot.
- Nome, descricao, roster, inicio, fim e duracao seguem o contrato.
- Data futura permanece igual a decisao.
- Data passada e movida semanalmente e o reagendamento fica visivel.
- `selectedDate` permanece como registro historico imutavel.
- Timeouts, reinicios e concorrencia nao criam eventos duplicados.
- Falhas transitorias usam backoff e falhas permanentes ficam `BLOCKED`.
- A mensagem de resultado mostra o estado e o link do evento.
- Falha ao sincronizar a mensagem nao invalida um evento criado.
- Os testes automatizados especificados passam.
- `npx prisma validate -- --dev`, `npm run check` e `npm run build` passam.

## Open Questions

Nenhuma questao funcional bloqueia esta feature.

Edicao e cancelamento de eventos, nomes customizados e notificacoes adicionais podem ser especificados futuramente sem alterar a idempotencia desta feature.
