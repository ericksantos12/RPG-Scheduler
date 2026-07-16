# Spec: Feature 003 - Fechamento e decisao da sondagem

**Status:** Aprovada em 2026-07-14

## Objective

Permitir o fechamento seguro de uma sondagem, calcular a adesao de todo o snapshot e publicar um resultado que seja automatico somente quando existir exatamente um dia com 100% de disponibilidade.

Quando nao houver uma decisao automatica, uma pessoa com `ManageGuild` devera escolher entre os dias elegiveis apresentados no canal de resultado. Isso inclui:

- mais de um dia com 100% de disponibilidade;
- nenhum dia com 100%, mas um ou mais dias empatados na maior adesao;
- nenhuma resposta, caso em que todas as datas candidatas possuem a mesma adesao de 0%.

### User stories

1. Como responsavel pela mesa, quero fechar a sondagem no prazo para impedir novas respostas e iniciar a decisao.
2. Como responsavel pela mesa, quero confirmar explicitamente um fechamento antecipado para evitar encerramentos acidentais.
3. Como jogador, quero que um unico dia com disponibilidade de todo o roster seja escolhido automaticamente.
4. Como responsavel pela mesa, quero escolher entre os melhores dias quando nao houver uma decisao automatica.
5. Como participante, quero que o resultado mostre adesao e ausentes de forma transparente.

### Scope

Incluido:

- comando `/sondagem fechar`;
- worker que fecha automaticamente sondagens ao atingir `closesAt`;
- confirmacao efemera para fechamento antes do prazo;
- bloqueio imediato de novas respostas;
- funcao pura para calcular adesao, consenso e candidatos administrativos;
- publicacao Components V2 no canal de resultado;
- mencao dos participantes que nao responderam;
- String Select publico restrito a `ManageGuild` para a escolha do dia;
- persistencia atomica da primeira escolha administrativa;
- edicao da mensagem da sondagem e do resultado para refletir o estado final;
- recuperacao e repeticao segura de publicacoes incompletas.

Nao incluido:

- abertura automatica no dia configurado;
- criacao ou atualizacao de Guild Scheduled Event;
- alteracao de uma escolha administrativa concluida;
- cancelamento ou reabertura de sondagem;
- limpeza de historico.

## Product Decisions

- `/sondagem fechar` exige `ManageGuild`.
- O fechamento automatico usa o `closesAt` imutavel da sondagem, sem reler a configuracao atual da guilda.
- O worker inicia com o bot, executa imediatamente e verifica prazos pelo menos uma vez por minuto.
- No prazo ou depois dele, o fechamento ocorre imediatamente.
- Antes do prazo, o bot exige confirmacao em um painel efemero.
- O fechamento antecipado nunca altera `cycleKey`, `candidateDates` ou os demais campos do snapshot. O registro do mesmo `[guildId, cycleKey]` continua existindo e bloqueia uma futura abertura automatica para esse ciclo.
- O denominador de adesao e sempre a quantidade total de `PollParticipant`.
- Participantes sem resposta contam como indisponiveis em todos os dias.
- Exatamente um dia com 100% e escolhido automaticamente.
- Mais de um dia com 100% exige escolha administrativa entre esses dias.
- Nenhum dia com 100% exige escolha administrativa entre os dias de maior adesao.
- Mesmo um unico lider abaixo de 100% exige confirmacao administrativa.
- Se ninguem responder, todas as datas candidatas ficam empatadas em 0% e permanecem disponiveis para escolha administrativa.
- O resultado sem decisao final mostra contagem e percentual de adesao de cada candidato.
- Participantes ausentes sao mencionados publicamente no resultado.
- A primeira escolha administrativa valida e definitiva.
- A criacao do evento Discord ocorrera em uma feature posterior.

## Interaction Contract

### `/sondagem fechar`

O comando existe apenas em guildas e exige `ManageGuild` nos metadados e durante a execucao.

O bot procura a sondagem ativa da guilda:

- `OPEN`: pode iniciar o fechamento;
- `CLOSING`: informa que outro processo esta fechando enquanto a lease estiver valida; uma lease expirada permite retomada segura;
- `AWAITING_ADMIN_DECISION`: retorna o link da mensagem de resultado pendente;
- `CLOSED`: informa que nao existe sondagem aberta e retorna o resultado mais recente quando disponivel;
- `PUBLISHING` ou `PUBLICATION_FAILED`: informa que a abertura ainda nao foi concluida.

Se nao houver sondagem ativa, o comando responde de forma efemera sem alterar dados.

### Fechamento automatico

Um evento `clientReady` inicia o worker de fechamento sem depender de comando administrativo. O worker:

1. Executa uma verificacao imediatamente apos o cliente estar pronto.
2. Repete a verificacao em intervalo fixo de no maximo 60 segundos.
3. Busca sondagens `OPEN` com `closesAt <= now`.
4. Retoma sondagens `CLOSING` cuja `closingLeaseUntil` expirou.
5. Tenta reconciliar resultados sem `resultMessageId` quando a decisao ja foi persistida.
6. Usa o mesmo servico de claim, decisao e publicacao chamado por `/sondagem fechar`.

O worker usa o instante UTC persistido em `Poll.closesAt`. Ele nao recalcula o prazo nem consulta `GuildScheduleConfig`, portanto uma mudanca posterior de dia, horario ou timezone nao altera a sondagem aberta.

Execucoes do intervalo nao se sobrepoem dentro do mesmo processo. Em mais de uma instancia do bot, o claim e a lease no PostgreSQL garantem que apenas uma processe cada sondagem. Uma falha e registrada por `pollId` e nao impede o processamento das demais sondagens nem o proximo ciclo do worker.

O atraso normal entre `closesAt` e o claim e de ate 60 segundos. Mesmo nesse intervalo, o responder da Feature 002 rejeita submits com `now >= closesAt`.

### Fechamento no prazo

Quando `now >= closesAt`, `/sondagem fechar` inicia o fechamento imediatamente e responde de forma efemera com o andamento e o link do resultado ao concluir.

### Fechamento antecipado

Quando `now < closesAt`, o comando responde com um painel efemero Components V2 contendo:

- aviso de que participantes ainda podem responder;
- progresso atual `X de Y`;
- prazo absoluto e relativo;
- botao `Confirmar fechamento`;
- botao `Cancelar`.

Os botoes usam rotas `poll/close-confirm/:pollId` e `poll/close-cancel/:pollId` com `ResponderType.Button`.

O responder de confirmacao verifica novamente guilda, `ManageGuild`, ID da sondagem e status `OPEN`. O cancelamento apenas atualiza o painel efemero e nao altera o banco.

Confirmar o fechamento antecipado altera somente o estado e os campos de fechamento/decisao. Por exemplo, uma sondagem aberta manualmente na quarta para o ciclo configurado de sexta, com fechamento no domingo e candidatos de segunda a sexta, continua com a sexta como `cycleKey` e com os mesmos cinco candidatos depois de encerrada.

### Claim atomico do fechamento

O fechamento comeca com uma atualizacao condicional `OPEN -> CLOSING`, preenchendo `closedAt` e uma lease curta em `closingLeaseUntil`. Somente o processo que alterar uma linha pode continuar. Chamadas concorrentes recebem o estado atual e nao calculam nem publicam outro resultado.

Se um processo falhar durante `CLOSING`, outra execucao de `/sondagem fechar` pode retomar o trabalho somente depois de `closingLeaseUntil`. A retomada renova a lease por atualizacao condicional e pode recalcular com seguranca, pois nenhuma resposta e aceita depois de `closedAt`.

A partir de `CLOSING`:

1. Novos submits de resposta sao rejeitados.
2. As respostas e participantes sao lidos em uma visao consistente.
3. O motor de decisao calcula o total de cada data candidata.
4. A decisao e os candidatos sao persistidos.
5. O status passa para `CLOSED` ou `AWAITING_ADMIN_DECISION`.
6. A mensagem da sondagem e editada para remover ou desabilitar o botao de resposta.
7. A mensagem de resultado e publicada ou reconciliada.

Falha ao editar a mensagem original nao desfaz o fechamento. O erro e registrado, pois os responders continuam protegidos pelo status persistido.

## Decision Engine

A funcao pura recebe:

- as datas candidatas persistidas em `Poll.candidateDates`;
- todos os IDs de participantes;
- no maximo uma resposta por participante;
- as datas selecionadas em cada resposta.

Para cada data candidata:

```text
availableCount = numero de participantes cuja resposta contem a data
percentage = availableCount / participantCount * 100
```

O percentual e exibido com no maximo uma casa decimal. Valores inteiros nao precisam de `.0`.

### Resultado automatico

Se exatamente uma data tiver `availableCount === participantCount`, o motor retorna:

- tipo `UNANIMOUS`;
- data escolhida;
- nenhum candidato administrativo.

A sondagem passa diretamente para `CLOSED`.

### Multiplos dias unanimes

Se mais de uma data tiver 100%, o motor retorna:

- tipo `ADMIN_FULL_CONSENSUS_TIE`;
- somente as datas com 100% como candidatas;
- totais e percentuais desses candidatos.

A sondagem passa para `AWAITING_ADMIN_DECISION`.

### Sem unanimidade

Se nenhuma data tiver 100%, o motor encontra o maior `availableCount` e retorna:

- tipo `ADMIN_NO_CONSENSUS`;
- todas as datas empatadas nesse maior valor;
- contagem e percentual de cada candidato.

Um unico candidato abaixo de 100% ainda exige confirmacao administrativa. Com zero respostas, o maior valor e zero e todas as datas de `candidateDates` sao candidatas.

## Result Message

A mensagem e publicada no `resultChannelId` do snapshot, usa `IsComponentsV2` e nao combina Components V2 com embed ou `content` tradicional.

### Resultado unanime

O container mostra:

- `Dia definido`;
- dia da semana, data local e horario do evento;
- `Y de Y participantes disponiveis`;
- indicacao de que o evento Discord ainda sera criado;
- um botao desabilitado com `customId` `poll/result/:pollId`, usado como marcador de reconciliacao.

### Decisao administrativa pendente

O container mostra:

- `Escolha administrativa necessaria`;
- motivo: varios dias unanimes ou ausencia de unanimidade;
- cada candidato com data, contagem e percentual;
- quantidade de respostas recebidas;
- mencao dos participantes sem resposta, quando houver;
- String Select com os candidatos e `customId` `poll/decision/:pollId`.

As mencoes usam `allowedMentions.users` contendo exatamente os IDs ausentes. `@everyone`, `@here`, roles e demais usuarios ficam desabilitados.

O String Select e um componente da mensagem, nao de modal, e usa `ResponderType.StringSelect`.

### Escolha administrativa

Ao receber `poll/decision/:pollId`, o responder valida:

- mesma guilda da sondagem;
- usuario com `ManageGuild`;
- status `AWAITING_ADMIN_DECISION`;
- exatamente um valor selecionado;
- data presente em `decisionCandidateDates`.

Uma transacao condicional persiste a escolha somente se o status ainda for `AWAITING_ADMIN_DECISION`. A primeira transacao valida:

- define `selectedDate`;
- define `selectedByUserId`;
- define `decisionReason` de acordo com o resultado calculado;
- define `decidedAt`;
- altera o status para `CLOSED`.

Interacoes posteriores recebem uma resposta efemera informando que o dia ja foi definido e nao alteram a escolha.

Depois do commit, a mensagem de resultado e editada:

- remove o select;
- mostra `Dia definido pelo administrador`;
- exibe data, horario e adesao do dia escolhido;
- preserva a informacao sobre ausentes;
- informa que o evento Discord ainda sera criado.

## Result Publication Idempotency

O resultado calculado e persistido antes da chamada ao Discord. `resultMessageId` e salvo apos a publicacao.

Se a publicacao falhar:

- o status e a decisao permanecem persistidos;
- `resultMessageId` permanece ausente;
- o erro e registrado;
- repetir `/sondagem fechar` tenta reconciliar e publicar o mesmo resultado, sem recalcular respostas.

Antes de reenviar, o bot busca mensagens recentes do proprio bot no canal de resultado e procura:

- `poll/result/:pollId` para resultado final;
- `poll/decision/:pollId` para decisao pendente.

Se encontrar a mensagem, persiste seu ID e atualiza seu conteudo para o estado atual. Se nao encontrar, publica uma unica nova mensagem.

## Data Model

### `PollStatus`

Adicionar:

- `CLOSING`;
- `AWAITING_ADMIN_DECISION`;
- manter `CLOSED` como estado final.

### `PollDecisionReason`

Novo enum:

- `UNANIMOUS`;
- `ADMIN_FULL_CONSENSUS_TIE`;
- `ADMIN_NO_CONSENSUS`.

### Campos adicionados a `Poll`

| Campo | Tipo | Regra |
|---|---|---|
| `decisionReason` | PollDecisionReason? | Preenchido ao calcular o resultado |
| `decisionCandidateDates` | String[] | Datas `YYYY-MM-DD`; vazio no consenso unico |
| `decisionMaxCount` | Int? | Maior adesao entre candidatos |
| `selectedDate` | String? | Data local `YYYY-MM-DD` escolhida |
| `selectedByUserId` | String? | Nulo para decisao unanime automatica |
| `closedAt` | DateTime? | Instante em que novas respostas foram bloqueadas |
| `decidedAt` | DateTime? | Instante da decisao automatica ou administrativa |
| `closingLeaseUntil` | DateTime? | Lease curta para recuperar processamento interrompido |
| `resultMessageId` | String? | Mensagem no canal de resultado |
| `resultPublishedAt` | DateTime? | Instante da publicacao ou reconciliacao |

Invariantes da aplicacao:

- `CLOSED` exige `selectedDate`, `decisionReason`, `closedAt` e `decidedAt`;
- `AWAITING_ADMIN_DECISION` exige `decisionReason`, candidatos nao vazios, `closedAt` e nenhuma escolha;
- `selectedByUserId` e obrigatorio para razoes administrativas e nulo para `UNANIMOUS`;
- candidatos e escolha pertencem a `Poll.candidateDates`;
- `closingLeaseUntil` e limpo ao sair de `CLOSING`.

Nao e necessario alterar `PollParticipant` ou `PollResponse` nesta feature.

## Tech Stack

- Node.js 20.12 ou superior.
- TypeScript 5.9 em ESM.
- `@constatic/base` 1.5.9 para comandos, eventos e responders roteados.
- `@magicyan/discord` 1.7.3 como primeira opcao para Components V2.
- `discord.js` 14.26.2 para permissoes, String Select e tipos sem wrapper.
- Prisma 6.14 com PostgreSQL.
- Zod 4.1 para parametros e valores selecionados.
- `Date` e `Intl` para formatacao das datas do snapshot.

## Commands

Ambiente de desenvolvimento:

```bash
npm run dev:dev
```

Validar e migrar o schema:

```bash
npx prisma validate -- --dev
npx prisma migrate dev --name add_poll_closing_and_decision -- --dev
npx prisma generate -- --dev
```

Executar os testes desta feature:

```bash
npx tsx --test src/functions/poll-decision.test.ts src/functions/poll-closing.test.ts
```

Verificar tipos e build:

```bash
npm run check
npm run build
```

## Project Structure

```text
prisma/models/
  poll.prisma                           -> estados e resultado persistido
prisma/migrations/                     -> migracao de fechamento e decisao
src/discord/commands/
  poll.ts                               -> adiciona /sondagem fechar
src/discord/events/
  poll-closing-scheduler.ts             -> inicia verificacao imediata e intervalo de fechamento
src/discord/responders/buttons/
  poll-closing.ts                       -> confirmacao ou cancelamento antecipado
src/discord/responders/selects/
  poll-decision.ts                      -> primeira escolha administrativa
src/functions/
  poll-decision.ts                      -> motor puro de adesao e candidatos
  poll-decision.test.ts                 -> testes da regra de decisao
  poll-closing.ts                       -> claim, persistencia e publicacao
  poll-closing.test.ts                  -> testes do fluxo de fechamento
docs/features/
  003-fechamento-e-decisao.md           -> esta especificacao
```

Os nomes exatos podem ser ajustados no plano sem alterar os contratos funcionais.

## Code Style

Regras de dominio permanecem separadas das interactions. Comandos e responders usam creators da Constatic por meio de `#base`; componentes preferem wrappers de `@magicyan/discord`.

```ts
type DayAvailability = {
    date: string;
    availableCount: number;
};

export function decidePoll(participantCount: number, availability: DayAvailability[]) {
    const unanimous = availability.filter(day => day.availableCount === participantCount);

    if (unanimous.length === 1) {
        return { type: "UNANIMOUS", selectedDate: unanimous[0].date } as const;
    }

    const candidates = unanimous.length > 1
        ? unanimous
        : availability.filter(day => day.availableCount === Math.max(...availability.map(item => item.availableCount)));

    return { type: unanimous.length > 1 ? "ADMIN_FULL_CONSENSUS_TIE" : "ADMIN_NO_CONSENSUS", candidates } as const;
}
```

Convencoes:

- codigo e identificadores em ingles; mensagens Discord em portugues;
- quatro espacos e ponto e virgula;
- imports ESM locais com extensao `.js`;
- motor de decisao puro, sem Prisma ou Discord;
- transicoes de status condicionais e verificadas pelo numero de linhas alteradas;
- nenhum efeito Discord dentro de transacao longa;
- mensagens Components V2 sem embed ou `content` tradicional;
- erros esperados sao efemeros e erros inesperados sao logados sem dados sensiveis.

## Testing Strategy

Os testes focam nas transicoes e no resultado observavel, usando fakes para Prisma e Discord.

### Motor de decisao

- consenso em exatamente um dia retorna `UNANIMOUS`;
- dois ou mais dias unanimes retornam somente esses dias;
- nenhum consenso retorna todos os dias empatados na maior adesao;
- um unico melhor dia abaixo de 100% ainda exige administrador;
- respostas ausentes reduzem o percentual de todos os dias;
- zero respostas retorna todas as datas candidatas com 0%;
- percentuais usam todo o snapshot como denominador;
- datas repetidas, invalidas ou fora de `candidateDates` sao rejeitadas antes do calculo.

### Fechamento

- worker executa imediatamente no `clientReady` e novamente em intervalo de ate 60 segundos;
- somente sondagens com `closesAt <= now` sao fechadas automaticamente;
- worker usa `Poll.closesAt` sem reler configuracao alterada;
- falha em uma sondagem nao interrompe o processamento das demais;
- duas instancias concorrentes continuam produzindo um unico fechamento;
- no prazo ou depois nao exige confirmacao;
- antes do prazo exige confirmacao e cancelar nao altera dados;
- fechamento antecipado preserva `cycleKey` e `candidateDates` e mantem `[guildId, cycleKey]` como guarda do ciclo;
- apenas um fechamento concorrente muda `OPEN` para `CLOSING`;
- processo interrompido em `CLOSING` so e retomado depois da expiracao da lease;
- submits sao rejeitados a partir de `CLOSING`;
- consenso unico termina em `CLOSED`;
- demais resultados terminam em `AWAITING_ADMIN_DECISION`;
- falha ao editar a mensagem da sondagem nao reabre a votacao;
- falha de publicacao preserva decisao e permite reconciliacao sem recalculo.

### Escolha administrativa

- usuario sem `ManageGuild` e rejeitado;
- data fora dos candidatos e rejeitada;
- primeira escolha valida fecha a sondagem;
- segunda escolha concorrente nao altera o resultado;
- mensagem final remove o select e preserva adesao e ausentes;
- `allowedMentions` contem somente participantes ausentes.

### Manual integration check

1. Tentar fechar antes do prazo, cancelar e confirmar que respostas continuam abertas.
2. Confirmar o fechamento antecipado e verificar que novas respostas sao rejeitadas.
3. Fechar uma sondagem com um unico dia unanime e conferir resultado automatico.
4. Fechar uma sondagem com varios dias unanimes e escolher pelo select.
5. Fechar sem unanimidade e confirmar contagem, percentual e mencao dos ausentes.
6. Escolher um dos melhores dias e tentar altera-lo com outro administrador.
7. Repetir `/sondagem fechar` e confirmar que nenhuma mensagem e duplicada.
8. Aguardar `closesAt` sem executar comando e confirmar o fechamento pelo worker em ate 60 segundos.

## Boundaries

### Always do

- Exigir `ManageGuild` no comando, confirmacao e select de decisao.
- Fazer claim atomico antes de calcular o resultado.
- Usar lease condicional para recuperar um fechamento interrompido.
- Usar todo o snapshot como denominador.
- Persistir resultado antes de publicar ou editar mensagens.
- Restringir `allowedMentions` aos participantes ausentes.
- Rejeitar respostas a partir de `CLOSING`.
- Preferir creators da Constatic e wrappers de `@magicyan/discord`.
- Executar testes, `npm run check` e `npm run build` antes de concluir.

### Ask first

- Escolher automaticamente qualquer resultado abaixo de 100%.
- Permitir alterar uma escolha administrativa final.
- Reabrir ou cancelar uma sondagem.
- Expor publicamente os dias escolhidos por cada participante.
- Criar o evento Discord nesta feature.
- Adicionar dependencia de calendario ou outra biblioteca.

### Never do

- Ignorar participantes sem resposta no denominador.
- Aceitar escolha fora de `decisionCandidateDates`.
- Permitir que duas transacoes definam resultados diferentes.
- Recalcular candidatos depois de entrar em `AWAITING_ADMIN_DECISION`.
- Mencionar usuarios fora da lista de ausentes.
- Misturar Components V2 com embed ou `content` tradicional.
- Editar manualmente `src/database/prisma/`.
- Criar evento Discord como efeito colateral do fechamento.

## Success Criteria

- `/sondagem fechar` fecha imediatamente no prazo ou exige confirmacao antes dele.
- Sondagens abertas fecham automaticamente em ate 60 segundos apos `closesAt`.
- Alterar a configuracao da guilda nao muda o prazo de uma sondagem existente.
- A transicao `OPEN -> CLOSING` impede processamentos concorrentes.
- Novas respostas sao rejeitadas assim que o fechamento e reivindicado.
- Um unico dia com 100% e escolhido automaticamente.
- Qualquer resultado sem decisao automatica persiste candidatos e aguarda `ManageGuild`.
- A mensagem pendente mostra contagem, percentual e menciona ausentes.
- Somente candidatos persistidos podem ser escolhidos.
- A primeira escolha administrativa e final e idempotente.
- A mensagem final informa data, horario e adesao sem revelar respostas individuais.
- Repeticoes e falhas de publicacao nao criam resultados duplicados.
- Nenhum Guild Scheduled Event e criado nesta feature.
- Os testes automatizados especificados passam.
- `npx prisma validate -- --dev`, `npm run check` e `npm run build` passam.

## Open Questions

Nenhuma questao funcional bloqueia esta feature.

O texto e a composicao visual final podem ser refinados no plano, preservando Components V2, candidatos persistidos, mencoes controladas e a primeira escolha como definitiva.
