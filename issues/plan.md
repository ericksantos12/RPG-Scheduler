# Implementation Plan — Agendador de Dia do RPG

## Overview

Implementar um bot do Discord que, por mesa (guilda), envia sondagens semanais de disponibilidade, coleta respostas dos jogadores via modal com select de múltipla escolha, calcula o dia em que todos podem jogar e cria um evento do Discord. O envio da sondagem, o fechamento e o horário do evento são configuráveis pelo mestre.

## Architecture Decisions

- **Uma guilda = uma mesa de RPG** (conforme PRD).
- **Scheduler baseado em cron ou intervalo com timezone**, lendo a configuração da guilda no banco a cada ciclo.
- **Jobs de agendamento reagem a mudanças de configuração sem exigir reinício do bot**.
- **Respostas são sobrescritas**: cada jogador pode responder várias vezes antes do fechamento; a última resposta vence.
- **Motor de decisão encapsulado em função pura**, sem depender do Discord.
- **Criação do evento usa a API de Guild Scheduled Events do discord.js**.

## Task List

### Phase 1: Foundation

#### Task 1: Estender schema do Prisma
**Owner:** Erick  
**Description:** Adicionar ao schema as tabelas/configurações necessárias: configuração da guilda (canais, dia/hora de envio, data/hora limite, timezone, horário do evento), sondagem atual/em andamento e respostas dos jogadores.  
**Acceptance criteria:**
- [ ] Tabela `Guild` estendida com campos de configuração.
- [ ] Tabela `Poll` (sondagem) com status, data de envio e data limite.
- [ ] Tabela `PollResponse` com guildId, pollId, userId e dias selecionados.
- [ ] Migração gerada e aplicável.

**Verification:**
- [ ] `npx prisma migrate dev` executa sem erros.
- [ ] `npm run check` passa.

**Dependencies:** None  
**Estimated scope:** Medium

---

#### Task 2: Comando slash de configuração da mesa
**Owner:** Henrique  
**Description:** Criar comando `/config` (ou similar) restrito a administradores/mestres para definir canal de sondagem, canal de resultado, dia/hora de envio, data/hora limite, timezone e horário do evento.  
**Acceptance criteria:**
- [ ] Comando valida permissões do usuário.
- [ ] Comando persiste as configurações no banco.
- [ ] Comando retorna confirmação visual (embed/ephemeral).

**Verification:**
- [ ] Build passa.
- [ ] Teste manual: invocar o comando e verificar persistência no banco.

**Dependencies:** Task 1  
**Estimated scope:** Medium

---

#### Task 3: Infraestrutura do scheduler
**Owner:** Henrique  
**Description:** Criar o serviço/job que verifica periodicamente (a cada minuto) quais guildas devem ter sondagem enviada ou fechada, de acordo com a configuração e timezone.  
**Acceptance criteria:**
- [ ] Scheduler executa em intervalo fixo e seguro.
- [ ] Scheduler consulta todas as guildas configuradas.
- [ ] Scheduler respeita timezone da guilda.
- [ ] Logs claros de execução e skip.

**Verification:**
- [ ] Build passa.
- [ ] Teste manual: forçar horários e verificar se o job aciona corretamente.

**Dependencies:** Task 1  
**Estimated scope:** Medium

---

### Checkpoint: Foundation
- [ ] Schema aprovado e migrado.
- [ ] Comando `/config` persiste valores.
- [ ] Scheduler executa e respeita timezone.
- [ ] `npm run check` limpo.

---

### Phase 2: Interação com jogadores

#### Task 4: Enviar mensagem de sondagem
**Owner:** Erick  
**Description:** Implementar a função que publica a mensagem de sondagem no canal configurado, contendo o botão para abrir o modal.  
**Acceptance criteria:**
- [ ] Mensagem é enviada apenas se a guilda estiver configurada.
- [ ] Mensagem inclui instruções e prazo.
- [ ] Botão tem `customId` roteável para o responder.
- [ ] Cria registro da `Poll` no banco com status `OPEN`.

**Verification:**
- [ ] Teste manual em servidor de teste.
- [ ] Build passa.

**Dependencies:** Tasks 1, 2  
**Estimated scope:** Small

---

#### Task 5: Modal com select de múltipla escolha
**Owner:** Erick  
**Description:** Criar o responder que abre o modal e o select de múltipla escolha com os dias da semana.  
**Acceptance criteria:**
- [ ] Clique no botão abre modal.
- [ ] Modal contém select multiselect com dias da semana.
- [ ] Submit do modal valida se há pelo menos um dia selecionado.

**Verification:**
- [ ] Teste manual no Discord.
- [ ] Build passa.

**Dependencies:** Task 4  
**Estimated scope:** Medium

---

#### Task 6: Persistir respostas dos jogadores
**Owner:** Erick  
**Description:** Ao submeter o modal, registrar ou atualizar a resposta do jogador para a sondagem atual.  
**Acceptance criteria:**
- [ ] Resposta é salva com userId, pollId e dias selecionados.
- [ ] Jogador pode sobrescrever a resposta enquanto a sondagem estiver aberta.
- [ ] Feedback visual de confirmação (ephemeral).

**Verification:**
- [ ] Teste manual: responder duas vezes e verificar overwrite.
- [ ] Build passa.

**Dependencies:** Task 5  
**Estimated scope:** Small

---

#### Task 7: Job de envio da sondagem
**Owner:** Henrique  
**Description:** Integrar o scheduler com a função de envio da mensagem, garantindo que cada guilda receba apenas uma sondagem por período configurado.  
**Acceptance criteria:**
- [ ] Scheduler dispara envio no dia/hora configurado.
- [ ] Não envia sondagem duplicada para o mesmo período.
- [ ] Não envia se já existir uma sondagem `OPEN` para a guilda.

**Verification:**
- [ ] Teste manual simulando horário de envio.
- [ ] Build passa.

**Dependencies:** Tasks 3, 4  
**Estimated scope:** Medium

---

### Checkpoint: Core Interaction
- [ ] Sondagem é enviada automaticamente no horário configurado.
- [ ] Jogadores conseguem responder via modal.
- [ ] Respostas são persistidas e sobrescritas corretamente.
- [ ] Não há envio duplicado.

---

### Phase 3: Decisão e eventos

#### Task 8: Job de fechamento da sondagem
**Owner:** Henrique  
**Description:** Integrar o scheduler para fechar a sondagem automaticamente na data/hora limite configurada.  
**Acceptance criteria:**
- [ ] Scheduler fecha sondagens abertas cujo prazo tenha expirado.
- [ ] Atualiza status da `Poll` para `CLOSED`.
- [ ] Dispara o cálculo do dia vencedor.

**Verification:**
- [ ] Teste manual simulando prazo expirado.
- [ ] Build passa.

**Dependencies:** Tasks 3, 6  
**Estimated scope:** Small

---

#### Task 9: Motor de decisão do dia vencedor
**Owner:** Erick  
**Description:** Implementar a lógica pura que, dado o conjunto de respostas, retorna o dia escolhido ou indica falta de consenso/empate.  
**Acceptance criteria:**
- [ ] Dia com 100% de disponibilidade é escolhido.
- [ ] Empate entre dias 100% → primeiro dia da semana.
- [ ] Sem consenso → retorna dias com maior adesão.
- [ ] Ignora jogadores que não responderam.

**Verification:**
- [ ] Validação manual com cenários de consenso, empate, sem consenso e respostas parciais.
- [ ] Build passa.

**Dependencies:** Task 6  
**Estimated scope:** Medium

---

#### Task 10: Publicar resultado
**Owner:** Erick  
**Description:** Após o fechamento, enviar mensagem no canal de resultado informando o dia escolhido ou a falta de consenso.  
**Acceptance criteria:**
- [ ] Mensagem de confirmação inclui dia, data e horário do evento.
- [ ] Mensagem de sem consenso lista os dias de maior adesão.
- [ ] Mensagem é enviada no canal configurado.

**Verification:**
- [ ] Teste manual em servidor de teste.
- [ ] Build passa.

**Dependencies:** Tasks 8, 9  
**Estimated scope:** Small

---

#### Task 11: Criar Guild Scheduled Event
**Owner:** Henrique  
**Description:** Quando há dia definido, criar um evento do Discord na guilda para o dia escolhido no horário configurado.  
**Acceptance criteria:**
- [ ] Evento é criado via API do discord.js.
- [ ] Data/hora do evento respeita timezone configurado.
- [ ] Evento tem título e descrição claros.
- [ ] Falhas são logadas sem quebrar o ciclo.

**Verification:**
- [ ] Teste manual em servidor de teste.
- [ ] Build passa.

**Dependencies:** Tasks 9, 10  
**Estimated scope:** Medium

---

### Checkpoint: Decision & Events
- [ ] Sondagem fecha automaticamente no horário limite.
- [ ] Dia vencedor é calculado corretamente.
- [ ] Resultado é publicado.
- [ ] Evento do Discord é criado no dia/hora certos.

---

### Phase 4: Polish e operações

#### Task 12: Comando manual de trigger
**Owner:** Henrique  
**Description:** Criar comandos `/sondagem enviar` e `/sondagem fechar` (ou similar) para permitir que o mestre dispare manualmente o envio ou fechamento.  
**Acceptance criteria:**
- [ ] Comando de enviar manual cria nova sondagem imediatamente.
- [ ] Comando de fechar manual encerra a sondagem atual e executa decisão/evento.
- [ ] Ambos restritos a administradores/mestres.

**Verification:**
- [ ] Teste manual.
- [ ] Build passa.

**Dependencies:** Tasks 7, 8, 11  
**Estimated scope:** Small

---

#### Task 13: Documentação e ajustes finais
**Owner:** Erick & Henrique
**Description:** Atualizar AGENTS.md com comandos e convenições novas; revisar mensagens do bot; ajustar logs e tratamento de erros.  
**Acceptance criteria:**
- [ ] AGENTS.md reflete novos comandos e variáveis de ambiente.
- [ ] Mensagens do bot revisadas e claras.
- [ ] Logs de erro cobrem falhas de envio, criação de evento e scheduler.

**Verification:**
- [ ] Revisão em par.
- [ ] `npm run check` e `npm run build` passam.

**Dependencies:** Task 12  
**Estimated scope:** Small

---

### Checkpoint: Complete
- [ ] Build limpo.
- [ ] Fluxo end-to-end validado em servidor de teste.
- [ ] Documentação atualizada.
- [ ] Pronto para review.

---

## Parallelization Notes

- **Erick** pode começar pelo schema e pela interação do jogador (modal/respostas), pois essas são as faces visuais e a lógica pura.
- **Henrique** pode começar pela configuração, scheduler e eventos do Discord.
- **Contrato crítico:** o schema das tabelas `Poll` e `PollResponse` deve ser definido na Task 1 e comunicado antes de Erick/Henrique avançarem para tarefas dependentes.
- **Reunião recomendada após o Checkpoint Foundation** para alinhar integração entre scheduler e envio/fechamento.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Mudança no schema após ambos os devs terem começado | High | Finalizar Task 1 e revisar em par antes de avançar para Tasks 2+. |
| Timezone causando envio em horário errado | High | Validar conversão de timezone com logs e testes manuais cobrindo edge cases. |
| Discord rate limit ao criar eventos/enviar mensagens | Medium | Adicionar retries e logs; não bloquear ciclo seguinte. |
| Evento do Discord não suportado em determinados tipos de servidor | Low | Validar permissões do bot e logar erro amigável. |
| Dois devs editando mesmos arquivos Prisma/env | Medium | Comunicar mudanças de schema e env; um único responsável por migrações. |

## Open Questions

- Devemos permitir sondagens com dias úteis apenas ou toda a semana?
- O bot deve mencionar/@everyone ou @here nos canais de sondagem/resultado?
