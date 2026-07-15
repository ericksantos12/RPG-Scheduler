# Spec: Feature 001 - Configuracao da mesa e roster

**Status:** Aprovada, revisada em 2026-07-14

## Objective

Permitir que um membro com a permissao Discord `ManageGuild` configure uma guilda como uma mesa de RPG e defina quais membros podem participar das sondagens.

Esta feature entrega o fundamento persistido para as sondagens futuras. Ao final, a guilda deve ter:

- um canal de texto para publicar a sondagem;
- um canal de texto para publicar o resultado;
- um canal de voz para o Guild Scheduled Event;
- dias e horarios de abertura e fechamento, alem do horario de inicio do evento;
- um timezone IANA, com `America/Sao_Paulo` como padrao;
- duracao esperada do evento;
- um roster de 1 a 25 membros humanos da guilda.

Os dias e horarios de abertura e fechamento sao configuraveis. As opcoes de disponibilidade serao todas as datas locais posteriores ao fechamento ate a proxima abertura, inclusive.

### User stories

1. Como responsavel pela mesa, quero configurar os canais e horarios usados pelo bot para preparar o agendamento semanal.
2. Como responsavel pela mesa, quero selecionar em lote os jogadores elegiveis para que somente o roster participe do consenso.
3. Como responsavel pela mesa, quero consultar a configuracao atual para identificar itens ausentes ou invalidos antes de abrir uma sondagem.
4. Como membro sem `ManageGuild`, nao devo conseguir alterar a configuracao nem o roster.

### Scope

Incluido:

- reestruturacao dos modelos Prisma de configuracao e roster;
- um unico comando slash para abrir o painel de configuracao;
- painel efemero Components V2 com paginacao, uma opcao por linha e botao acessorio;
- seletor multiplo de usuarios para substituir o roster dentro do painel;
- visualizacao privada e imediata da configuracao atual;
- validacao de permissao, canais, horarios, timezone e membros;
- indicacao objetiva de configuracao pronta ou incompleta.

Nao incluido:

- abertura manual ou automatica de sondagens;
- snapshot do roster em uma sondagem;
- coleta de disponibilidade;
- calculo de consenso ou escolha administrativa entre dias empatados;
- publicacao de resultado;
- criacao do Guild Scheduled Event;
- scheduler e idempotencia de ciclos.

## Product Decisions

- Uma guilda representa exatamente uma mesa de RPG.
- Somente membros com `ManageGuild` podem consultar ou alterar a configuracao administrativa.
- O roster e explicito, substituido em lote por um User Select e limitado a 25 jogadores.
- Bots nao podem fazer parte do roster.
- Cada opcao alterada no painel e persistida imediatamente.
- Uma configuracao parcialmente preenchida pode ser persistida, mas permanece com estado `Configuracao incompleta` e nao pode originar sondagens.
- Alterar o roster no futuro nao alterara participantes de uma sondagem ja aberta; a feature de sondagem devera criar um snapshot em `PollParticipant`.
- Dia e horario de abertura e fechamento sao configuraveis no timezone da guilda.
- Cada ciclo fecha na primeira ocorrencia configurada posterior a sua abertura.
- Os dias candidatos comecam no dia local seguinte ao fechamento e terminam na proxima data de abertura, inclusive.
- A quantidade de dias candidatos varia entre 1 e 7.
- Quando mais de um dia tiver consenso total, uma pessoa com `ManageGuild` devera escolher o dia. Nao havera desempate automatico.
- O evento futuro sera associado a um canal de voz configurado.
- Os dados atuais podem ser recriados; nao e necessaria migracao de compatibilidade para `GuildChannel`, `Member` ou campos de configuracao existentes em `Guild`.

## Interaction Contract

### `/configurar`

Este e o unico comando desta feature. Ele nao possui subcomandos nem opcoes e somente pode ser executado em guildas por membros com `ManageGuild`.

O comando responde com um painel efemero Components V2. Apesar de cumprir o papel visual de um embed administrativo, o painel nao usa `EmbedBuilder`, porque mensagens Components V2 nao podem combinar containers com embeds ou `content` tradicional.

O painel usa `IsComponentsV2` e e composto por:

- um `Container` principal;
- titulo, descricao da pagina e indicador `Pagina N de 3` com `TextDisplay`;
- uma `Section` por opcao, mostrando nome, valor atual ou `Nao configurado` e um botao acessorio `Alterar`;
- uma divisoria entre cada opcao de configuracao;
- mais de um `Container` na mesma pagina quando necessario para respeitar o limite de componentes, sem alterar a paginacao;
- navegacao `Anterior` e `Proxima` na parte inferior;
- estado global `Pronta para sondagem` ou `Configuracao incompleta`;
- lista exata de pendencias da guilda.

Os botoes de navegacao atualizam a mesma mensagem efemera. Nao devem criar novas respostas a cada pagina. A pagina atual faz parte do `customId` roteavel e nunca e armazenada no banco.

Os responders seguem rotas no formato `configuration/page/:page`, `configuration/edit/:field/:page` e `configuration/submit/:field/:page`. Navegacao e abertura de modal usam `ResponderType.Button`. Como os modais partem de botoes na mensagem, o submit registra `ResponderType.Modal` e `ResponderType.ModalComponent` para cobrir a classificacao da Constatic instalada, inclusive nos modais com Channel Select ou User Select.

### Pagina 1 - Canais

| Linha | Valor | Acao do botao |
|---|---|---|
| Canal da sondagem | Mencao ou `Nao configurado` | Abre modal V2 com Channel Select restrito a canal de texto ou anuncios |
| Canal do resultado | Mencao ou `Nao configurado` | Abre modal V2 com Channel Select restrito a canal de texto ou anuncios |
| Canal do evento | Mencao ou `Nao configurado` | Abre modal V2 com Channel Select restrito a canal de voz; Stage Channel nao e aceito |

Cada select dentro de modal deve estar envolvido por um label criado com o wrapper apropriado. Ao submeter, o bot valida que o canal ainda pertence a guilda e que o bot consegue acessa-lo, persiste somente a opcao alterada e renderiza novamente a pagina com o valor novo.

### Pagina 2 - Agenda

| Linha | Valor | Regra |
|---|---|---|
| Dia de abertura | Dia da semana ou `Nao configurado` | String Select de domingo a sabado |
| Horario de abertura | `HH:mm` ou `Nao configurado` | Horario local no dia configurado |
| Dia de fechamento | Dia da semana ou `Nao configurado` | String Select de domingo a sabado |
| Horario de fechamento | `HH:mm` ou `Nao configurado` | Primeira ocorrencia posterior a abertura |
| Horario do evento | `HH:mm` ou `Nao configurado` | Horario do dia escolhido |
| Timezone | IANA ou `America/Sao_Paulo` | Deve ser reconhecido pelo runtime |
| Duracao | Horas ou `4 horas` | De 0,5 a 24 horas, em intervalos de meia hora |

Cada botao abre um modal V2 focado em uma unica opcao, com o valor atual como padrao quando disponivel. Quando ainda nao houver valor, a propriedade `value` do Text Input deve ser omitida em vez de enviada como string vazia. Dias usam String Select envolvido por label e horarios usam `HH:mm`. Ao submeter um valor valido, apenas aquela opcao e persistida e a pagina e renderizada novamente. Um valor invalido nao altera o banco nem fecha o fluxo de configuracao.

### Pagina 3 - Jogadores

A pagina mostra a quantidade e a lista do roster atual em uma `Section`, com o botao acessorio `Alterar jogadores`.

O botao abre um modal V2 com User Select multiplo, envolvido por label, usando `minValues: 1` e `maxValues: 25`. Os membros atuais devem aparecer pre-selecionados quando a API do componente permitir.

Ao confirmar:

- todos os usuarios selecionados devem continuar sendo membros da guilda;
- bots sao rejeitados e listados na resposta de erro;
- a selecao valida substitui o roster inteiro em uma unica transacao;
- uma falha nao pode apagar nem alterar parcialmente o roster anterior;
- a pagina e renderizada novamente com a quantidade e os jogadores persistidos.

### Persistencia e atualizacao do painel

Cada alteracao valida e persistida imediatamente. `GuildScheduleConfig` pode existir com campos ainda ausentes. Depois de qualquer submit, o bot recalcula o estado global e atualiza a mensagem efemera original sempre que o tipo de interaction permitir; se a API exigir uma resposta separada, ela tambem deve ser efemera e o painel precisa permanecer como fonte visual principal.

Uma configuracao esta pronta somente quando todos os campos obrigatorios sao validos e o roster possui entre 1 e 25 membros validos. Features posteriores devem recusar abertura manual ou automatica enquanto esse estado for incompleto.

## Data Model

### `Guild`

Mantem somente identidade, timestamps e relacoes. Os campos de configuracao atuais deixam de pertencer a este modelo. O `@unique` redundante de `id` deve ser removido, pois `@id` ja garante unicidade.

### `GuildScheduleConfig`

Relacao 1:1 obrigatoria a partir do momento em que a configuracao e salva:

| Campo | Tipo | Regra |
|---|---|---|
| `guildId` | String | PK, FK para `Guild.id`, cascade ao excluir a guilda |
| `pollChannelId` | String? | Ausente ate ser configurado |
| `resultChannelId` | String? | Ausente ate ser configurado |
| `eventVoiceChannelId` | String? | Ausente ate ser configurado |
| `pollSendDay` | Int? | Ausente ou 0, domingo, a 6, sabado |
| `pollSendHour` | Int? | Ausente ou 0 a 23 |
| `pollSendMinute` | Int? | Ausente ou 0 a 59 |
| `pollCloseDay` | Int? | Ausente ou 0, domingo, a 6, sabado |
| `pollCloseHour` | Int? | Ausente ou 0 a 23 |
| `pollCloseMinute` | Int? | Ausente ou 0 a 59 |
| `eventHour` | Int? | Ausente ou 0 a 23 |
| `eventMinute` | Int? | Ausente ou 0 a 59 |
| `eventDurationMinutes` | Int | 30 a 1.440, default 240 |
| `timezone` | String | Obrigatorio, default `America/Sao_Paulo` |
| `createdAt` | DateTime | Default `now()` |
| `updatedAt` | DateTime | `@updatedAt` |

As faixas e o timezone sao validados na aplicacao antes da persistencia. A ausencia do registro representa uma guilda que nunca alterou uma opcao. Um registro parcial e um rascunho persistido valido, mas nao esta pronto para originar sondagens. Valores invalidos nunca sao persistidos.

### `RosterMember`

Substitui o modelo generico `Member` e torna explicita a elegibilidade para sondagens:

| Campo | Tipo | Regra |
|---|---|---|
| `guildId` | String | FK para `Guild.id`, cascade ao excluir a guilda |
| `userId` | String | ID do usuario Discord |
| `createdAt` | DateTime | Default `now()` |

A chave primaria composta e `[guildId, userId]`. O limite de 25 membros e a exclusao de bots sao invariantes da camada de aplicacao, pois dependem do estado atual do Discord.

### Remocoes

- Remover `GuildChannel`; canais configurados sao IDs Discord validados diretamente na guilda.
- Remover `Member`; seu papel passa a ser exercido por `RosterMember`.
- Remover de `Guild` os campos `pollChannelId`, `resultChannelId`, `sendDay`, `sendHour`, `sendMinute`, `deadlineDay`, `deadlineHour`, `deadlineMinute`, `timezone`, `eventHour`, `eventMinute` e `eventDurationMinutes`.

### Contract for later features

Esta feature nao deve usar `Poll` nem `PollResponse`. Antes da primeira sondagem, uma especificacao posterior devera:

- adicionar uma chave idempotente de ciclo unica por guilda;
- copiar configuracao relevante para a sondagem;
- copiar o roster para `PollParticipant`;
- garantir que apenas participantes do snapshot possam responder;
- persistir estado de fechamento, resultado, mensagem final e evento Discord.

## Tech Stack

- Node.js 20.12 ou superior.
- TypeScript 5.9 em ESM.
- `@constatic/base` 1.5.9 para comandos e responders autodetectados.
- `discord.js` 14.26.2 para permissoes, comandos e User Select.
- `@magicyan/discord` 1.7.3 como primeira opcao para wrappers de componentes e respostas Components V2.
- Prisma 6.14 com PostgreSQL.
- Zod 4.1 para validacao de entradas.
- Node.js Test Runner executado por `tsx`; nenhuma dependencia de teste nova nesta feature.

## Commands

Ambiente de desenvolvimento:

```bash
npm run dev:dev
```

Validar o schema Prisma:

```bash
npx prisma validate -- --dev
```

Criar e aplicar a migracao no ambiente de desenvolvimento:

```bash
npx prisma migrate dev --name configure_guild_and_roster -- --dev
```

Regenerar o cliente Prisma:

```bash
npx prisma generate -- --dev
```

Executar os testes desta feature:

```bash
npx tsx --test src/functions/guild-configuration.test.ts src/functions/roster.test.ts
```

Verificar tipos e gerar o build:

```bash
npm run check
npm run build
```

## Project Structure

```text
prisma/models/
  guild.prisma                         -> Guild e GuildScheduleConfig
  roster-member.prisma                 -> roster explicito da guilda
prisma/migrations/                     -> migracao da nova estrutura
src/discord/commands/
  configurar.ts                        -> unico comando /configurar
src/discord/responders/buttons/
  guild-configuration.ts               -> paginacao e abertura dos editores
src/discord/responders/modals/
  guild-configuration.ts               -> submit de canais, agenda e roster
src/functions/
  guild-configuration.ts               -> parse, validacao e persistencia da configuracao
  guild-configuration.test.ts          -> testes de comportamento da configuracao
  roster.ts                            -> validacao e substituicao transacional do roster
  roster.test.ts                       -> testes de comportamento do roster
src/database/prisma/                   -> cliente gerado; nunca editar manualmente
docs/features/
  001-configuracao-da-mesa-e-roster.md -> esta especificacao
```

Os nomes exatos podem ser ajustados no plano se a arquitetura existente exigir, sem mudar os contratos funcionais desta especificacao.

## Code Style

Codigo e identificadores usam ingles; mensagens visiveis no Discord usam portugues. Funcoes de dominio recebem dados simples e retornam resultados explicitos, sem depender diretamente de uma interaction.

Todo modulo Discord deve usar `createCommand` e `createResponder` exportados por `#base`, preservando a autodeteccao da Constatic. Para composicao visual, preferir os wrappers de `@magicyan/discord`, incluindo `createContainer`, `createSection`, `createTextDisplay`, `createModal`, `createLabel`, `createModalFields` e `createRow`. Uma classe builder do `discord.js` so deve ser usada quando nao existir wrapper equivalente ou quando o wrapper exigir o builder como acessorio.

```ts
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const guildConfigurationPatchSchema = z.object({
    pollChannelId: z.string().min(1),
    resultChannelId: z.string().min(1),
    eventVoiceChannelId: z.string().min(1),
    pollSendDay: z.number().int().min(0).max(6),
    pollSendTime: timeSchema,
    pollCloseDay: z.number().int().min(0).max(6),
    pollCloseTime: timeSchema,
    eventTime: timeSchema,
    timezone: z.string(),
    eventDurationHours: z.number().min(0.5).max(24).multipleOf(0.5),
}).partial().refine(patch => Object.keys(patch).length === 1);

export function parseGuildConfigurationPatch(input: unknown) {
    return guildConfigurationPatchSchema.parse(input);
}
```

O painel segue este formato conceitual:

```ts
createCommand({
    name: "configurar",
    description: "Configura a mesa de RPG",
    async run(interaction) {
        await interaction.reply({
            flags: ["Ephemeral", "IsComponentsV2"],
            components: [createConfigurationPanel(1)],
        });
    },
});

function createConfigurationPanel(page: number) {
    return createContainer(
        createTextDisplay(`## Configuracao da mesa\nPagina ${page} de 3`),
        createSection("Canal da sondagem\nNao configurado", createEditButton("poll-channel")),
        createRow(createPreviousButton(page), createNextButton(page)),
    );
}
```

Convencoes:

- quatro espacos e ponto e virgula, seguindo o codigo atual;
- imports ESM com extensao `.js` para arquivos locais;
- validacao na fronteira antes de chamar Prisma;
- `upsert` para configuracao e transacao para substituicao do roster;
- respostas administrativas sempre efemeras;
- erros esperados retornam mensagens acionaveis; erros inesperados sao logados sem expor detalhes internos.

## Testing Strategy

Os testes devem observar entradas e saidas publicas, sem acoplar ao formato interno das funcoes.

### Unit tests

`guild-configuration.test.ts` cobre:

- parsing de `HH:mm` nos limites `00:00` e `23:59`;
- rejeicao de horas e minutos fora da faixa;
- aceitacao de dias de 0 a 6 e rejeicao de valores fora da faixa;
- timezone IANA valido e invalido;
- duracao minima, maxima e fora da faixa;
- aceitacao de exatamente uma opcao valida por alteracao;
- preservacao de todas as demais opcoes ao aplicar uma alteracao;
- persistencia e deteccao de configuracao incompleta;
- calculo do estado pronta/incompleta.

O parser de rotas tambem deve rejeitar pagina fora do intervalo 1 a 3 e nomes de campo desconhecidos.

`roster.test.ts` cobre:

- roster valido com 1 e 25 membros;
- rejeicao de roster vazio ou com mais de 25 membros;
- rejeicao de bots, membros ausentes e IDs duplicados;
- substituicao integral em caso de sucesso;
- preservacao integral do roster anterior em caso de falha.

Dependencias Discord e Prisma devem ser substituidas por fakes nas unidades de dominio. Os testes nao verificam detalhes visuais dos componentes.

### Manual integration check

Em uma guilda de teste:

1. Confirmar que um membro sem `ManageGuild` nao consegue executar `/configurar` nem acionar seus responders.
2. Confirmar que `/configurar` cria uma unica resposta efemera Components V2 sem embed tradicional.
3. Navegar pelas tres paginas e confirmar que os botoes atualizam a mesma mensagem.
4. Salvar uma unica opcao e confirmar que o rascunho incompleto permanece no PostgreSQL.
5. Preencher todas as opcoes e confirmar a mudanca para `Pronta para sondagem`.
6. Selecionar varios membros e confirmar que o roster anterior foi substituido.
7. Tentar selecionar um bot e confirmar que nenhuma alteracao foi persistida.
8. Excluir ou invalidar um canal configurado e confirmar que o painel indica a pendencia.

Nao ha meta percentual de cobertura nesta feature. Todos os comportamentos de validacao e atomicidade listados acima precisam de teste automatizado.

## Boundaries

### Always do

- Exigir guilda e `ManageGuild` em cada execucao, inclusive nos responders.
- Validar novamente membros e canais no momento da persistencia.
- Persistir imediatamente cada opcao valida e recalcular o estado completo/incompleto.
- Substituir o roster em uma unica transacao.
- Usar respostas efemeras para configuracao e roster.
- Usar Components V2 no painel e nos modais compativeis.
- Preferir os creators da Constatic e os wrappers de `@magicyan/discord` antes de builders diretos.
- Executar testes, `npm run check` e `npm run build` antes de considerar a feature concluida.

### Ask first

- Alterar a regra que gera candidatos do dia seguinte ao fechamento ate a proxima abertura.
- Aumentar o roster acima de 25 membros.
- Adicionar dependencias de producao ou teste.
- Alterar novamente o schema alem dos modelos e campos aprovados nesta especificacao.
- Alterar configuracao de CI ou scripts de deploy.

### Never do

- Aceitar configuracao ou roster por DM.
- Permitir bots ou usuarios externos no roster.
- Persistir valores invalidos ou considerar um rascunho parcial pronto para sondagem.
- Apagar o roster anterior antes de validar integralmente a nova selecao.
- Editar arquivos em `src/database/prisma/` manualmente.
- Registrar tokens, secrets ou URLs de banco em codigo, logs ou testes.
- Iniciar uma sondagem como efeito colateral desta feature.
- Misturar Components V2 com `EmbedBuilder`, `content` ou componentes legados na mensagem do painel.

## Success Criteria

- `GuildScheduleConfig` existe em relacao 1:1 com `Guild`, sem os antigos campos opcionais de agenda em `Guild`.
- `RosterMember` representa inequivocamente entre 1 e 25 jogadores elegiveis por guilda.
- `GuildChannel` e `Member` deixam de existir e a migracao pode ser aplicada em um banco de desenvolvimento vazio.
- `/configurar` e o unico comando da feature e abre um painel efemero Components V2 paginado.
- Cada opcao aparece em sua propria linha com valor atual e botao acessorio.
- Dias e horarios de abertura e fechamento podem ser configurados independentemente.
- A navegacao percorre tres paginas atualizando a mesma mensagem sempre que suportado pela interaction.
- Um usuario com `ManageGuild` consegue criar, atualizar e visualizar toda a configuracao pelo painel.
- Um usuario com `ManageGuild` consegue substituir o roster com um User Select multiplo aberto pelo painel.
- Usuarios sem `ManageGuild`, bots e membros de outra guilda nao conseguem alterar dados.
- Configuracoes incompletas sao persistidas como rascunho e nunca sao consideradas prontas.
- Entradas invalidas nao alteram o valor persistido anteriormente.
- Falhas ao substituir o roster preservam integralmente o estado anterior.
- A visualizacao informa corretamente se a guilda esta pronta para uma futura sondagem.
- Modulos Discord usam creators da Constatic e preferem wrappers de `@magicyan/discord` quando disponiveis.
- Os testes automatizados especificados passam.
- `npx prisma validate -- --dev`, `npm run check` e `npm run build` passam.

## Open Questions

Nenhuma questao funcional bloqueia esta feature.

Detalhes de texto e composicao visual das respostas podem ser definidos no plano, desde que mantenham as respostas administrativas efemeras e todos os estados descritos neste documento.
