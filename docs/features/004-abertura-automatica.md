# Spec: Feature 004 - Abertura automatica da sondagem

**Status:** Aprovada em 2026-07-14

## Objective

Abrir automaticamente a sondagem de cada guilda no dia e horario configurados, sem exigir reinicio quando a configuracao mudar e sem criar duplicatas apos atrasos, reinicios ou execucoes concorrentes.

O worker existente passa a cuidar do ciclo completo de agenda:

1. processar fechamentos vencidos;
2. recuperar processamentos interrompidos;
3. identificar aberturas devidas;
4. executar catch-up enquanto o fechamento ainda estiver no futuro;
5. publicar a sondagem usando o mesmo servico da abertura manual.

### User stories

1. Como responsavel pela mesa, quero que a sondagem abra no dia e horario configurados para nao depender de uma acao manual semanal.
2. Como responsavel pela mesa, quero que uma breve indisponibilidade do bot nao elimine o ciclo quando ainda houver tempo para responder.
3. Como participante, quero receber a mesma mensagem e experiencia tanto na abertura automatica quanto na manual.
4. Como responsavel pela mesa, quero que alteracoes de agenda sejam aplicadas sem reiniciar o bot.
5. Como responsavel pela mesa, quero ser avisado uma unica vez quando uma decisao anterior impedir o proximo ciclo.

### Scope

Incluido:

- extensao do worker da Feature 003 para abertura automatica;
- calculo da ocorrencia de abertura mais recente e do fechamento correspondente;
- catch-up antes de `closesAt`;
- descarte de ciclos cujo fechamento ja passou;
- reutilizacao do servico de abertura, snapshot, publicacao e reconciliacao;
- ordem fechamento antes de abertura;
- protecao para uma unica sondagem ativa por guilda;
- aviso deduplicado quando `AWAITING_ADMIN_DECISION` bloquear o ciclo;
- leitura recorrente da configuracao sem cache permanente.

Nao incluido:

- criacao de Guild Scheduled Event;
- lembretes por DM;
- alteracao automatica de uma decisao administrativa;
- abertura de ciclos ja expirados;
- mais de uma sondagem ativa por guilda;
- limpeza de historico.

## Product Decisions

- O worker executa imediatamente em `clientReady` e depois em intervalo de no maximo 60 segundos.
- Cada tick processa fechamentos antes de aberturas.
- O worker le `GuildScheduleConfig` e o roster atuais em cada avaliacao relevante.
- Uma mudanca de configuracao nao exige reinicio.
- Uma sondagem existente continua usando seu proprio snapshot e `closesAt`.
- Se o horario de abertura passou, mas o fechamento ainda esta no futuro, o bot abre a sondagem atrasada.
- Se o fechamento daquele ciclo ja passou, o ciclo e ignorado.
- O bot nao abre antecipadamente o ciclo seguinte para compensar um ciclo perdido.
- `AWAITING_ADMIN_DECISION`, `OPEN`, `CLOSING`, `PUBLISHING` e `PUBLICATION_FAILED` bloqueiam nova abertura.
- Um bloqueio por decisao administrativa gera no maximo um aviso publico por `cycleKey`.
- A abertura automatica produz exatamente o mesmo snapshot, mensagem, mencoes e responders da abertura manual.
- Calculos usam `Date` e `Intl`, sem dependencia adicional.

## Scheduling Contract

### Worker unico

O evento `clientReady` registra um unico loop de agenda. A Feature 004 amplia o worker de fechamento da Feature 003; nao cria um segundo `setInterval`.

Em cada tick:

1. Impedir sobreposicao com outro tick do mesmo processo.
2. Processar sondagens `OPEN` vencidas e leases expiradas de fechamento.
3. Reconciliar resultados pendentes.
4. Consultar guildas com alguma configuracao de agenda.
5. Avaliar e abrir ciclos devidos.
6. Isolar e registrar falhas por guilda antes de continuar.

Em multiplas instancias, constraints e transicoes condicionais do PostgreSQL continuam sendo a autoridade. Locks apenas em memoria nao sao considerados protecao suficiente.

### Calculo da janela de abertura

A funcao de agenda recebe `now` e todos os campos necessarios da configuracao. Ela retorna um dos estados:

- `WAITING`: a janela anterior terminou e a proxima abertura esta no futuro;
- `DUE`: a abertura mais recente ja ocorreu e seu fechamento esta no futuro;
- `INVALID_CONFIG`: faltam campos ou algum valor e invalido.

Para calcular:

1. Obter data, weekday e horario locais de `now` no timezone configurado.
2. Encontrar a ocorrencia mais recente de `pollSendDay` em `pollSendHour:pollSendMinute` que seja menor ou igual a `now`.
3. A partir dessa abertura, encontrar a primeira ocorrencia de `pollCloseDay` e horario estritamente posterior.
4. Gerar `candidateDates` do dia seguinte ao fechamento ate a proxima data de abertura, inclusive.
5. Usar essa proxima data de abertura como `cycleKey`.
6. Se a janela mais recente terminou, calcular a proxima abertura e retornar `WAITING`.
7. Comparar `now` com os instantes da janela ativa.

Comparacoes de igualdade sao inclusivas para abertura e exclusivas para fechamento:

```text
scheduledOpenAt <= now < closesAt  => DUE
now >= closesAt                   => WAITING pela proxima abertura
```

O calculo nao depende do timezone do sistema operacional. Conversoes locais para UTC usam `Intl` e sao verificadas pelas partes locais resultantes.

### Exemplo 1

Configuracao:

- abre sexta-feira;
- fecha domingo;
- datas candidatas: segunda-feira ate sexta-feira seguinte.

Se o bot voltar no sabado, o estado e `DUE` e a sondagem abre atrasada. Se voltar depois do fechamento de domingo, o estado e `WAITING` e nada e publicado ate a proxima abertura.

### Exemplo 2

Configuracao:

- abre quarta-feira;
- fecha sabado;
- datas candidatas: domingo, segunda, terca e quarta.

O `cycleKey` e a data da quarta-feira que encerra a lista de candidatos.

## Automatic Opening Flow

Para um ciclo `DUE`:

1. Verificar se ja existe `Poll` com `[guildId, cycleKey]`.
2. Se estiver `PUBLISHING` ou `PUBLICATION_FAILED`, executar a reconciliacao da Feature 002.
3. Se estiver em outro estado, considerar o ciclo ja tratado e nao criar outro registro.
4. Verificar se existe outra sondagem ativa para a guilda.
5. Validar configuracao completa, canais e roster atual.
6. Chamar o servico de abertura com o ciclo pre-calculado.

O servico compartilhado recebe um objeto de ciclo explicito com:

- `scheduledOpenAt`;
- `closesAt`;
- `cycleKey`;
- `candidateDates`.

`/sondagem abrir` continua calculando esse objeto a partir de `now`; o worker o calcula a partir da ocorrencia agendada. Todo o restante do fluxo e comum.

### Configuracao incompleta

Se a configuracao ou roster estiver incompleto, o worker nao cria `Poll`. O erro e registrado com `guildId` e campos pendentes, sem tokens ou dados sensiveis.

Enquanto o ciclo permanecer `DUE`, ticks posteriores podem tentar novamente. Assim, corrigir `/configurar` antes de `closesAt` permite a abertura atrasada sem reinicio. Depois de `closesAt`, o ciclo passa a `EXPIRED` e nao e recuperado.

Nesse ultimo caso, `EXPIRED` descreve o ciclo perdido, nao o retorno da funcao para a proxima janela, que passa a ser `WAITING`.

### Sondagem anterior ativa

Uma sondagem ativa bloqueia a nova abertura.

- `OPEN`, `CLOSING`, `PUBLISHING` ou `PUBLICATION_FAILED`: registrar o bloqueio; a propria recuperacao desse estado ocorre nos fluxos existentes.
- `AWAITING_ADMIN_DECISION`: registrar o bloqueio e publicar ou atualizar um aviso no canal de resultado da sondagem anterior.

O aviso Components V2 informa:

- que o novo ciclo nao foi aberto;
- o `cycleKey` bloqueado;
- que uma pessoa com `ManageGuild` deve concluir a escolha existente;
- link da mensagem com o String Select, quando disponivel.

O aviso menciona apenas `@here` se isso vier a ser aprovado em outra feature; nesta feature ele nao gera mencoes.

## Blocked Notice Idempotency

Para evitar um aviso a cada minuto, `Poll` recebe:

- `blockedCycleKey String?`;
- `blockedNoticeMessageId String?`;
- `blockedNoticeAt DateTime?`.

Ao detectar `AWAITING_ADMIN_DECISION`, o worker faz uma atualizacao condicional:

- se `blockedCycleKey` ja for igual ao ciclo devido e houver `blockedNoticeMessageId`, nao publica novamente;
- se a chave for igual, mas o ID estiver ausente, tenta reconciliar antes de reenviar;
- se for diferente, persiste o novo `blockedCycleKey` antes da chamada ao Discord;
- se a publicacao falhar, mantem `blockedNoticeMessageId` ausente e tenta reconciliar no proximo tick;
- antes de reenviar, busca uma mensagem do proprio bot marcada com `poll/blocked/:pollId/:cycleKey`.

Quando a decisao anterior for concluida e o ciclo ainda estiver `DUE`, o proximo tick pode abrir a sondagem normalmente. O aviso anterior permanece como registro historico e nao interfere no novo `Poll`.

## Idempotency and Concurrency

- `@@unique([guildId, cycleKey])` continua impedindo dois registros para o mesmo ciclo.
- O servico trata conflito unico como sinal para carregar e reconciliar o registro vencedor.
- A constraint e os estados de publicacao protegem execucoes simultaneas em mais de uma instancia.
- O worker nunca envia mensagem antes de obter ou carregar o `Poll` persistido.
- Uma sondagem manual para o mesmo ciclo impede a abertura automatica duplicada.
- Uma sondagem manual ativa de outro ciclo tambem bloqueia a abertura, respeitando a regra de uma ativa por guilda.

Registros `PUBLISHING` ou `PUBLICATION_FAILED` cujo `closesAt` passou sao reconciliados antes de qualquer descarte. Se uma mensagem for encontrada, o registro e promovido e fechado pelo fluxo normal. Se nenhuma mensagem existir, o status passa para `EXPIRED` e deixa de bloquear ciclos futuros.

## Data Model

### `PollStatus`

Adicionar `EXPIRED` para uma tentativa de publicacao cujo prazo terminou sem mensagem Discord recuperavel. Esse estado e terminal e nao produz resultado nem evento.

### Campos adicionados a `Poll`

| Campo | Tipo | Regra |
|---|---|---|
| `scheduledOpenAt` | DateTime? | Instante agendado; nulo para abertura manual |
| `blockedCycleKey` | String? | Ultimo ciclo bloqueado por decisao pendente |
| `blockedNoticeMessageId` | String? | Mensagem deduplicada de bloqueio |
| `blockedNoticeAt` | DateTime? | Instante da publicacao ou reconciliacao |

`sentAt` continua representando a publicacao real. Em catch-up, `scheduledOpenAt < sentAt`.

Nenhuma alteracao e necessaria em `GuildScheduleConfig`, `PollParticipant` ou `PollResponse`.

## Tech Stack

- Node.js 20.12 ou superior.
- TypeScript 5.9 em ESM.
- `@constatic/base` 1.5.9 para `createEvent` e o fluxo compartilhado de comandos/responders.
- `@magicyan/discord` 1.7.3 como primeira opcao para o aviso Components V2.
- `discord.js` 14.26.2 para cliente e tipos sem wrapper equivalente.
- Prisma 6.14 com PostgreSQL.
- `Date` e `Intl` para agenda e timezone.

## Commands

Ambiente de desenvolvimento:

```bash
npm run dev:dev
```

Validar e migrar o schema:

```bash
npx prisma validate -- --dev
npx prisma migrate dev --name add_automatic_poll_opening -- --dev
npx prisma generate -- --dev
```

Executar os testes desta feature:

```bash
npx tsx --test src/functions/poll-schedule.test.ts src/functions/poll-opening.test.ts src/functions/poll-scheduler.test.ts
```

Verificar tipos e build:

```bash
npm run check
npm run build
```

## Project Structure

```text
prisma/models/
  poll.prisma                           -> dados da abertura agendada e aviso bloqueado
prisma/migrations/                     -> migracao da abertura automatica
src/discord/events/
  poll-scheduler.ts                     -> worker unico de abertura e fechamento
src/functions/
  poll-schedule.ts                      -> calcula DUE, WAITING e o ciclo
  poll-schedule.test.ts                 -> testes de agenda e catch-up
  poll-opening.ts                       -> aceita ciclo explicito e permanece compartilhado
  poll-opening.test.ts                  -> abertura manual e automatica
  poll-scheduler.ts                     -> ordem, isolamento e processamento do tick
  poll-scheduler.test.ts                -> testes do worker
docs/features/
  004-abertura-automatica.md            -> esta especificacao
```

O plano deve substituir o nome anterior `poll-closing-scheduler.ts` por `poll-scheduler.ts`, pois passa a existir um unico worker para os dois sentidos do ciclo.

## Code Style

O evento apenas controla o intervalo. Calculo e processamento permanecem em funcoes testaveis que recebem `now` explicitamente.

```ts
createEvent({
    name: "clientReady",
    async run(client) {
        await startPollScheduler(client, { intervalMs: 60_000 });
    },
});

export async function runPollSchedulerTick(now: Date) {
    await processDueClosings(now);
    await processDueOpenings(now);
}
```

Convencoes:

- usar `createEvent` de `#base` para registro pela Constatic;
- codigo e identificadores em ingles; mensagens Discord em portugues;
- quatro espacos e ponto e virgula;
- imports ESM locais com extensao `.js`;
- um unico intervalo sem sobreposicao por processo;
- `now` injetado em calculos e testes;
- nenhuma chamada Discord dentro de transacao longa;
- falhas isoladas por guilda ou sondagem;
- logs sem tokens, URLs privadas ou respostas dos jogadores.

## Testing Strategy

Os testes usam relogio injetado, fakes de Prisma e Discord e nao aguardam intervalos reais.

### Calculo da agenda

- antes da proxima abertura, sem janela ativa, retorna `WAITING`;
- exatamente na abertura retorna `DUE`;
- depois da abertura e antes do fechamento retorna `DUE`;
- exatamente no fechamento retorna `WAITING` para a proxima abertura;
- depois do fechamento retorna `WAITING`;
- sexta/domingo gera candidatos de segunda a sexta;
- quarta/sabado gera candidatos de domingo a quarta;
- configuracoes com mesmo dia de abertura e fechamento usam a primeira hora de fechamento estritamente posterior;
- timezone configurado independe do timezone da maquina;
- mudanca de offset preserva as partes locais configuradas.

### Worker

- fechamentos sao processados antes das aberturas;
- tick concorrente no mesmo processo e ignorado enquanto o anterior executa;
- falha de uma guilda nao impede as demais;
- configuracao corrigida durante a janela permite catch-up;
- ciclo expirado nunca cria `Poll`;
- publicacao incompleta depois do prazo vira `EXPIRED` somente se nenhuma mensagem puder ser reconciliada;
- mudanca de configuracao e observada sem reinicio;
- sondagem manual do mesmo ciclo impede duplicata automatica;
- duas instancias concorrentes produzem um unico `Poll` e uma unica mensagem.

### Bloqueio

- cada estado ativo impede nova abertura;
- `AWAITING_ADMIN_DECISION` publica um unico aviso por `cycleKey`;
- ticks seguintes nao duplicam o aviso;
- falha de publicacao e reconciliada antes de reenviar;
- concluir a decisao permite abertura no tick seguinte se o ciclo continuar `DUE`.

### Manual integration check

1. Configurar uma abertura para o minuto seguinte e confirmar a publicacao automatica.
2. Reiniciar o bot depois da abertura e antes do fechamento e confirmar catch-up sem duplicata.
3. Reiniciar depois do fechamento e confirmar que o ciclo expirado e ignorado.
4. Alterar dia ou horario e confirmar que o worker usa a nova configuracao sem reinicio.
5. Manter uma decisao pendente e confirmar um unico aviso de bloqueio.
6. Concluir a decisao durante a janela e confirmar a abertura no tick seguinte.
7. Fazer fechamento e abertura vencerem no mesmo tick e confirmar a ordem.

## Boundaries

### Always do

- Processar fechamentos antes de aberturas.
- Usar `closesAt` do snapshot para sondagens existentes.
- Revalidar configuracao, canais e roster antes de abrir.
- Reutilizar o servico da abertura manual.
- Fazer catch-up somente enquanto `now < closesAt`.
- Usar constraints de banco como protecao entre instancias.
- Deduplicar avisos por `cycleKey`.
- Preferir creators da Constatic e wrappers de `@magicyan/discord`.
- Executar testes, `npm run check` e `npm run build` antes de concluir.

### Ask first

- Abrir ciclos cujo fechamento ja passou.
- Abrir antecipadamente o proximo ciclo.
- Permitir mais de uma sondagem ativa.
- Alterar a ordem fechamento antes de abertura.
- Adicionar mencoes ao aviso de bloqueio.
- Adicionar biblioteca de calendario, fila ou scheduler externo.

### Never do

- Criar um segundo timer independente para abertura.
- Recalcular `closesAt` de uma sondagem existente usando configuracao nova.
- Enviar mensagem antes de persistir ou reconciliar `Poll`.
- Publicar aviso de bloqueio a cada tick.
- Fazer retry infinito dentro do mesmo tick.
- Misturar Components V2 com embed ou `content` tradicional.
- Editar manualmente `src/database/prisma/`.

## Success Criteria

- Uma configuracao valida abre a sondagem automaticamente no horario devido.
- O atraso normal do worker e de no maximo 60 segundos.
- Reinicio antes do fechamento realiza catch-up sem duplicata.
- Reinicio no fechamento ou depois ignora o ciclo expirado.
- Fechamentos sao processados antes de aberturas no mesmo tick.
- Alteracoes em `/configurar` sao observadas sem reinicio.
- Abertura manual e automatica produzem o mesmo contrato de snapshot e mensagem.
- Uma sondagem ativa bloqueia a proxima abertura.
- Decisao administrativa pendente gera um unico aviso por ciclo.
- Multiplas instancias continuam criando um unico registro e uma unica mensagem.
- Nenhum Guild Scheduled Event e criado nesta feature.
- Os testes automatizados especificados passam.
- `npx prisma validate -- --dev`, `npm run check` e `npm run build` passam.

## Open Questions

Nenhuma questao funcional bloqueia esta feature.

Metricas e alertas externos do worker podem ser especificados posteriormente sem alterar a regra de catch-up ou idempotencia.
