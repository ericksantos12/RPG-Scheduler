# Spec: Feature 002 - Sondagem manual e respostas

**Status:** Aprovada, revisada em 2026-07-14

## Objective

Permitir que uma pessoa com `ManageGuild` abra manualmente uma sondagem semanal e que os jogadores do roster registrem ou alterem sua disponibilidade ate o prazo.

Esta feature entrega a primeira fatia completa do fluxo de jogadores:

1. `/sondagem abrir` valida a configuracao da mesa.
2. O bot cria um snapshot imutavel da configuracao e do roster.
3. Uma mensagem publica Components V2 menciona os participantes e apresenta as datas candidatas do ciclo.
4. Cada participante abre um modal e seleciona uma ou mais datas.
5. A ultima resposta valida de cada participante prevalece.
6. A mensagem publica mostra apenas a contagem de respostas, sem revelar escolhas individuais.

### User stories

1. Como responsavel pela mesa, quero abrir uma sondagem manualmente para iniciar a coleta sem esperar pelo scheduler.
2. Como jogador do roster, quero selecionar todas as datas em que posso jogar e confirmar o que foi salvo.
3. Como jogador, quero alterar minha resposta antes do fechamento para corrigir enganos.
4. Como responsavel pela mesa, quero ver quantos participantes responderam sem expor suas disponibilidades.
5. Como membro fora do snapshot, nao devo conseguir responder mesmo que tenha acesso ao canal.

### Scope

Incluido:

- reestruturacao de `Poll` e `PollResponse` para suportar snapshot e idempotencia;
- criacao de `PollParticipant`;
- comando manual `/sondagem abrir`;
- calculo do proximo fechamento e das datas ate a abertura seguinte com `Date` e `Intl`;
- mensagem publica Components V2 com mencoes controladas e progresso `X de Y`;
- botao, modal com String Select multiplo e submit da resposta;
- gravacao e sobrescrita da resposta;
- protecao contra sondagens ou mensagens duplicadas.

Nao incluido:

- scheduler e abertura automatica no dia configurado;
- fechamento persistido automatico ou manual;
- calculo de consenso;
- escolha administrativa quando houver mais de um dia compativel;
- publicacao do resultado;
- criacao do Guild Scheduled Event;
- limpeza de historico.

## Product Decisions

- O comando administrativo e `/sondagem abrir`, protegido por `ManageGuild`.
- A abertura manual e imediata e nao depende do dia ou horario configurado para abertura automatica.
- O fechamento ocorre na proxima ocorrencia futura do dia e horario configurados, no timezone do snapshot.
- Se o comando for executado no proprio dia antes do horario de fechamento, o fechamento ocorre no mesmo dia.
- Se for executado no horario de fechamento ou depois dele, o fechamento ocorre na semana seguinte.
- As opcoes comecam no dia local seguinte ao fechamento e terminam na proxima data de abertura, inclusive.
- A lista possui de 1 a 7 datas locais no formato `YYYY-MM-DD`.
- O `cycleKey` e a proxima data local de abertura posterior ao fechamento, no formato `YYYY-MM-DD`.
- A abertura manual preserva o ciclo configurado mesmo quando ocorre antes do dia de abertura. Por exemplo, abertura configurada na sexta e fechamento no domingo, executada manualmente na quarta, fecha no domingo, oferece segunda a sexta e usa essa sexta como `cycleKey`.
- So pode existir uma sondagem ativa por guilda.
- Uma tentativa concorrente ou repetida para o mesmo ciclo reutiliza o registro existente e nunca cria outra mensagem publica.
- O roster e a configuracao sao copiados na abertura. Alteracoes em `/configurar` nao afetam a sondagem existente.
- A mensagem menciona somente os participantes do snapshot.
- O progresso publico mostra apenas `X de Y participantes responderam`.
- Respostas individuais e dias selecionados sao privados.
- A ultima resposta valida enviada antes de `closesAt` substitui integralmente a anterior.
- Calculos de calendario usam somente `Date` e `Intl`; nenhuma biblioteca de data e adicionada.

## Interaction Contract

### `/sondagem abrir`

O comando existe apenas em guildas e exige `ManageGuild` tanto nos metadados do comando quanto na verificacao durante a execucao.

Antes de criar uma sondagem, o bot valida:

- existe `GuildScheduleConfig` pronta;
- os tres canais do snapshot ainda existem e pertencem a guilda;
- o canal de sondagem aceita mensagens do bot;
- timezone e horarios continuam validos;
- o roster possui entre 1 e 25 membros humanos que ainda pertencem a guilda;
- nao existe outra sondagem ativa para a guilda.

Se a configuracao estiver incompleta, a resposta efemera lista as pendencias e orienta o uso de `/configurar`.

Se ja existir uma sondagem `OPEN`, o bot nao cria registro nem mensagem. A resposta efemera informa o prazo e inclui o link da mensagem existente quando `messageId` estiver disponivel.

Se houver uma publicacao incompleta para o mesmo ciclo, o comando executa a reconciliacao descrita em Idempotencia antes de tentar enviar qualquer mensagem.

### Calculo do ciclo

O calculo recebe `now`, timezone, dia de abertura, dia de fechamento e horario de fechamento como argumentos explicitos para permanecer testavel.

1. Obter as partes locais de `now` com `Intl.DateTimeFormat(..., { timeZone })`.
2. Encontrar a proxima ocorrencia do `pollCloseDay` no horario configurado.
3. Se hoje for o dia de fechamento, usar hoje somente quando a hora local for anterior ao fechamento configurado.
4. Converter essa data e horario locais para um instante UTC armazenado em `closesAt`.
5. Encontrar a primeira ocorrencia de `pollSendDay` estritamente posterior a data local de fechamento.
6. Gerar todas as datas locais desde o dia seguinte ao fechamento ate essa proxima abertura, inclusive.
7. Persistir a lista ordenada em `candidateDates` e usar sua ultima data como `cycleKey`.

O instante da abertura manual nao redefine o inicio do ciclo. `closesAt`, `candidateDates` e `cycleKey` continuam derivados do fechamento futuro e da abertura configurada seguinte, e o indice unico `[guildId, cycleKey]` permanece a protecao contra outra abertura do mesmo ciclo.

Conversoes devem ser implementadas em uma funcao de dominio isolada. Nao e permitido depender do timezone do sistema operacional. Casos em que o offset local muda durante o intervalo devem ser cobertos por testes com `Intl` e corrigidos iterativamente ate as partes locais resultarem na data e hora solicitadas.

### Mensagem publica

A mensagem usa `IsComponentsV2`, sem `content` ou embeds, e prefere wrappers de `@magicyan/discord`.

O `Container` apresenta:

- titulo da sondagem;
- mencao dos participantes do snapshot;
- todas as datas candidatas com dia da semana e data local;
- prazo absoluto e relativo do Discord;
- progresso `0 de Y participantes responderam`;
- botao `Informar disponibilidade` com `customId` roteavel `poll/respond/:pollId`.

`allowedMentions.users` contem exatamente os IDs do snapshot. `@everyone`, `@here`, roles e usuarios externos nao podem ser mencionados.

### Abertura do modal

O botao e tratado por `createResponder` com `ResponderType.Button`.

Antes de mostrar o modal, o responder valida novamente:

- a interaction pertence a mesma guilda da sondagem;
- a sondagem esta `OPEN`;
- o instante atual e anterior a `closesAt`;
- o usuario existe em `PollParticipant`.

O modal e criado preferencialmente com `createModal` e `createLabel`. Ele contem um `StringSelectMenu` multiplo envolvido por label, com:

- uma opcao para cada data candidata, entre 1 e 7;
- label no formato `Segunda-feira - 20/07`;
- valor igual a data local `YYYY-MM-DD`;
- `minValues: 1` e `maxValues` igual a quantidade de candidatos;
- opcoes anteriormente salvas marcadas como default quando houver resposta.

O `customId` do modal segue `poll/submit/:pollId`.

### Submit da resposta

O submit e tratado por `createResponder` com `ResponderType.Modal`, mesmo que o modal contenha um String Select.

O responder repete todas as validacoes de guilda, status, prazo e participacao. Os valores devem ser distintos e pertencer exatamente a `candidateDates`.

Em uma transacao:

1. Confirmar novamente que a sondagem continua aberta e dentro do prazo.
2. Fazer `upsert` da resposta por `[pollId, userId]`.
3. Substituir integralmente `selectedDates`.
4. Contar quantos participantes possuem resposta.

A confirmacao e efemera e lista as datas efetivamente persistidas. Depois do commit, o bot atualiza a mensagem publica com a nova contagem. O conteudo nunca revela os dias escolhidos nem diferencia respostas novas de alteracoes.

Se duas respostas forem processadas simultaneamente, cada atualizacao consulta a contagem apos o proprio commit. A contagem persistida nao e armazenada em `Poll`; ela e sempre derivada de `PollResponse`.

## Idempotency

A criacao combina constraint de banco e reconciliacao da mensagem Discord:

1. Criar `Poll` com status `PUBLISHING`, `cycleKey` unico e snapshots em uma transacao.
2. Enviar a mensagem com o ID da sondagem no `customId` do botao.
3. Persistir `messageId`, `sentAt` e alterar o status para `OPEN`.
4. Se o envio falhar, marcar `PUBLICATION_FAILED`, registrar o erro e responder de forma efemera sem criar outro `Poll`.

Ao repetir `/sondagem abrir` para um registro `PUBLISHING` ou `PUBLICATION_FAILED`, o bot consulta mensagens recentes enviadas pelo proprio bot no canal do snapshot e procura o `customId` `poll/respond/:pollId`:

- se encontrar, salva o `messageId` e promove a sondagem para `OPEN`;
- se nao encontrar, tenta publicar novamente usando o mesmo `Poll`;
- nunca cria um segundo registro para o mesmo `[guildId, cycleKey]`.

Uma sondagem `OPEN` sempre bloqueia outra abertura, mesmo que pertenca a outro ciclo. Sondagens cujo prazo passou continuam bloqueando ate a feature de fechamento processa-las; o comando informa que o fechamento esta pendente em vez de descartar respostas silenciosamente.

## Data Model

### `PollStatus`

Valores usados nesta feature:

- `PUBLISHING`;
- `OPEN`;
- `PUBLICATION_FAILED`;
- `CLOSED`, reservado para a feature de fechamento.

### `Poll`

| Campo | Tipo | Regra |
|---|---|---|
| `id` | String | PK com `cuid()` |
| `guildId` | String | FK para `Guild.id`, cascade |
| `activeGuildId` | String? | FK unica para a guilda enquanto a sondagem estiver ativa |
| `cycleKey` | String | Proxima data de abertura em `YYYY-MM-DD` |
| `status` | PollStatus | Inicia como `PUBLISHING` |
| `closesAt` | DateTime | Instante UTC do fechamento |
| `candidateDates` | String[] | Datas locais ordenadas entre fechamento e proxima abertura |
| `pollChannelId` | String | Snapshot |
| `resultChannelId` | String | Snapshot |
| `eventVoiceChannelId` | String | Snapshot |
| `timezone` | String | Snapshot |
| `pollSendDay` | Int | Snapshot de 0, domingo, a 6, sabado |
| `pollCloseDay` | Int | Snapshot de 0, domingo, a 6, sabado |
| `pollCloseHour` | Int | Snapshot |
| `pollCloseMinute` | Int | Snapshot |
| `eventHour` | Int | Snapshot |
| `eventMinute` | Int | Snapshot |
| `eventDurationMinutes` | Int | Snapshot |
| `messageId` | String? | ID da mensagem publica |
| `sentAt` | DateTime? | Preenchido apos publicacao |
| `createdAt` | DateTime | Default `now()` |
| `updatedAt` | DateTime | `@updatedAt` |

Constraints:

- `@@unique([guildId, cycleKey])`;
- `messageId` unico quando presente;
- `activeGuildId` recebe `guildId` em `PUBLISHING`, `OPEN` ou `PUBLICATION_FAILED` e fica nulo em estados terminais;
- `activeGuildId @unique` garante no banco uma unica sondagem ativa por guilda sem SQL de migracao manual.

### `PollParticipant`

Snapshot do roster:

| Campo | Tipo | Regra |
|---|---|---|
| `pollId` | String | FK para `Poll.id`, cascade |
| `userId` | String | ID Discord copiado do roster |
| `createdAt` | DateTime | Default `now()` |

Chave primaria composta `[pollId, userId]`.

### `PollResponse`

| Campo | Tipo | Regra |
|---|---|---|
| `pollId` | String | Parte da PK e FK para `PollParticipant.pollId` |
| `userId` | String | Parte da PK e FK para `PollParticipant.userId` |
| `selectedDates` | String[] | Valores distintos contidos em `Poll.candidateDates` |
| `createdAt` | DateTime | Default `now()` |
| `updatedAt` | DateTime | `@updatedAt` |

A chave primaria e `[pollId, userId]`. A relacao composta com `PollParticipant` impede respostas de usuarios fora do snapshot. O antigo `id` sintetico e removido por nao ter uso de dominio.

## Tech Stack

- Node.js 20.12 ou superior.
- TypeScript 5.9 em ESM.
- `@constatic/base` 1.5.9 para `createCommand`, `createResponder` e roteamento de `customId`.
- `discord.js` 14.26.2 para permissoes e tipos sem wrapper equivalente.
- `@magicyan/discord` 1.7.3 como primeira opcao para Components V2 e modais.
- Prisma 6.14 com PostgreSQL.
- Zod 4.1 para parametros de rota e valores do modal.
- `Date` e `Intl` para calendario e timezone, sem dependencia adicional.

## Commands

Ambiente de desenvolvimento:

```bash
npm run dev:dev
```

Validar e migrar o schema no ambiente de desenvolvimento:

```bash
npx prisma validate -- --dev
npx prisma migrate dev --name add_manual_poll_and_responses -- --dev
npx prisma generate -- --dev
```

Executar os testes desta feature:

```bash
npx tsx --test src/functions/poll-cycle.test.ts src/functions/poll-opening.test.ts src/functions/poll-response.test.ts
```

Verificar tipos e build:

```bash
npm run check
npm run build
```

## Project Structure

```text
prisma/models/
  poll.prisma                           -> Poll, PollParticipant e PollResponse
prisma/migrations/                     -> migracao da sondagem e snapshots
src/discord/commands/
  poll.ts                               -> /sondagem abrir
src/discord/responders/buttons/
  poll-response.ts                      -> abre o modal de disponibilidade
src/discord/responders/modals/
  poll-response.ts                      -> valida e persiste a resposta
src/functions/
  poll-cycle.ts                         -> calculo do ciclo com Date e Intl
  poll-cycle.test.ts                    -> testes de datas e timezone
  poll-opening.ts                       -> snapshot, publicacao e reconciliacao
  poll-opening.test.ts                  -> testes do fluxo de abertura
  poll-response.ts                      -> elegibilidade, upsert e progresso
  poll-response.test.ts                 -> testes do fluxo de resposta
docs/features/
  002-sondagem-manual-e-respostas.md    -> esta especificacao
```

Os nomes exatos podem ser ajustados no plano sem alterar os contratos funcionais.

## Code Style

Modulos Discord usam obrigatoriamente os creators da Constatic por meio de `#base`. Wrappers de `@magicyan/discord` sao preferidos para containers, sections, text displays, labels e modais. Builders diretos ficam restritos a componentes sem wrapper equivalente.

```ts
const pollRouteSchema = z.object({
    pollId: z.string().cuid(),
});

createResponder({
    customId: "poll/respond/:pollId",
    types: [ResponderType.Button],
    cache: "cached",
    parse: pollRouteSchema.parse,
    async run(interaction, { pollId }) {
        const modal = await createAvailabilityModal(interaction.user.id, pollId);
        await interaction.showModal(modal);
    },
});
```

Convencoes:

- codigo e identificadores em ingles; mensagens Discord em portugues;
- quatro espacos e ponto e virgula;
- imports locais ESM com extensao `.js`;
- funcoes de calendario recebem `now` explicitamente;
- datas persistidas como instantes UTC ou datas locais `YYYY-MM-DD`, conforme o campo;
- validacao de autorizacao e prazo repetida no submit;
- efeitos Discord executados fora de transacoes longas de banco;
- erros esperados geram respostas efemeras; erros inesperados sao logados sem dados sensiveis.

## Testing Strategy

Os testes focam em comportamento observavel e usam fakes para Prisma e Discord.

### Ciclo

- qualquer dia configurado pode ser usado como abertura ou fechamento;
- no dia de fechamento, um horario futuro usa o mesmo dia;
- no horario de fechamento ou depois, usa a ocorrencia da semana seguinte;
- candidatos comecam no dia seguinte ao fechamento e terminam na proxima abertura, inclusive;
- sexta com fechamento domingo gera segunda a sexta;
- quarta com fechamento sabado gera domingo a quarta;
- a lista possui entre 1 e 7 datas locais ordenadas e sem duplicatas;
- `cycleKey` e estavel para instantes do mesmo ciclo;
- timezone informado e respeitado sem depender do timezone da maquina;
- pelo menos um timezone com mudanca de offset confirma as partes locais de `closesAt`.

### Abertura

- configuracao incompleta, canal invalido ou roster invalido bloqueiam sem escrita;
- snapshot permanece igual apos mudancas em configuracao e roster;
- sondagem ativa bloqueia nova abertura e retorna a mensagem atual;
- chamadas concorrentes para o mesmo ciclo produzem um unico `Poll`;
- falha de publicacao marca `PUBLICATION_FAILED`;
- reconciliacao encontra mensagem existente antes de reenviar;
- mencoes sao limitadas aos participantes do snapshot.

### Respostas

- participante pode responder e sobrescrever a resposta;
- membro fora do snapshot e rejeitado;
- resposta no instante do prazo ou depois e rejeitada;
- lista vazia, duplicada ou com data fora de `candidateDates` e rejeitada;
- confirmacao mostra as datas persistidas;
- progresso conta participantes com resposta, nao quantidade de submits;
- falha transacional preserva a resposta anterior.

### Manual integration check

1. Configurar uma guilda e abrir a sondagem com `/sondagem abrir`.
2. Confirmar snapshot, datas do ciclo, mencoes e `0 de Y` na mensagem.
3. Tentar abrir novamente e confirmar que nao ha duplicata.
4. Responder como participante e confirmar retorno efemero e progresso `1 de Y`.
5. Alterar a resposta e confirmar que o progresso permanece `1 de Y`.
6. Tentar responder com usuario fora do snapshot.
7. Alterar configuracao e roster e confirmar que a sondagem aberta nao muda.
8. Simular horario igual ao fechamento e confirmar rejeicao da resposta.

## Boundaries

### Always do

- Exigir `ManageGuild` para `/sondagem abrir`.
- Revalidar configuracao e roster antes de criar snapshots.
- Usar constraints e transacoes para proteger idempotencia e elegibilidade.
- Revalidar guilda, participante, status e prazo no submit.
- Usar `allowedMentions` restrito ao snapshot.
- Preferir creators da Constatic e wrappers de `@magicyan/discord`.
- Executar testes, `npm run check` e `npm run build` antes de concluir.

### Ask first

- Permitir mais de uma sondagem ativa por guilda.
- Alterar a regra que vai do dia seguinte ao fechamento ate a proxima abertura.
- Expor nomes, respostas ou dias escolhidos publicamente.
- Adicionar biblioteca de datas ou qualquer outra dependencia.
- Permitir respostas de membros fora do snapshot.

### Never do

- Criar sondagem com configuracao incompleta ou roster vazio.
- Recalcular snapshot depois da abertura.
- Confiar somente na visibilidade do botao para autorizacao.
- Aceitar resposta no prazo ou depois dele.
- Mencionar `@everyone`, `@here`, roles ou usuarios fora do snapshot.
- Misturar Components V2 com embeds ou `content` tradicional.
- Editar manualmente o cliente em `src/database/prisma/`.
- Fechar a sondagem, calcular resultado ou criar evento nesta feature.

## Success Criteria

- `/sondagem abrir` cria exatamente uma sondagem e uma mensagem para o ciclo.
- A sondagem armazena snapshots imutaveis de configuracao e participantes.
- O ciclo fecha no proximo dia/horario configurado e oferece as datas ate a abertura seguinte.
- A mensagem Components V2 menciona somente o snapshot e mostra progresso `X de Y`.
- Apenas participantes conseguem abrir e submeter o modal antes do prazo.
- Cada participante possui no maximo uma resposta e pode substitui-la integralmente.
- A confirmacao efemera mostra as datas realmente persistidas.
- A mensagem publica nao revela escolhas individuais.
- Sondagem ativa e repeticoes concorrentes nao geram duplicatas.
- Falhas entre banco e Discord permanecem reconciliaveis pelo mesmo `Poll`.
- Os testes automatizados especificados passam.
- `npx prisma validate -- --dev`, `npm run check` e `npm run build` passam.

## Open Questions

Nenhuma questao funcional bloqueia esta feature.

A composicao visual final pode ser refinada no plano, desde que preserve Components V2, privacidade, mencoes controladas e os contratos desta especificacao.
