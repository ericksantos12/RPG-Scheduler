# Product Requirements Document — Agendador de Dia do RPG

## Problem Statement

Coordenar o dia da semana em que todos os jogadores de uma mesa de RPG estão disponíveis é um processo manual, repetitivo e propenso a erros. Atualmente isso geralmente acontece por mensagens informais no Discord: alguém pergunta, cada jogador responde em horários diferentes, respostas são esquecidas ou enterradas no chat, e o mestre precisa manualmente comparar disponibilidades, decidir o dia e criar um lembrete/evento. Isso consome tempo do mestre, pode causar decisões baseadas em informações incompletas e aumenta o risco de faltas na sessão.

## Solution

Um bot do Discord que automatiza o ciclo semanal de agendamento:

1. Em um dia e hora configuráveis pelo mestre, o bot envia automaticamente uma mensagem de sondagem em um canal configurado da guilda.
2. Cada jogador clica em um botão na mensagem para abrir um modal.
3. Dentro do modal, o jogador seleciona, em um select de múltipla escolha, os dias da semana em que está disponível.
4. A sondagem permanece aberta até uma data e hora limite também configuráveis.
5. Após o fechamento, o bot calcula o dia em que todos os jogadores responderam que estão disponíveis.
6. Em caso de empate entre dias com 100% de disponibilidade, o bot escolhe o primeiro dia da semana entre os empatados.
7. Se não houver nenhum dia com 100% de disponibilidade, o bot envia uma mensagem informando que não houve consenso e mostra o(s) dia(s) com maior adesão.
8. Quando há um dia definido, o bot envia uma mensagem de confirmação em um canal configurável e cria um Discord Guild Scheduled Event naquele dia, no horário configurado.

O objetivo é eliminar a coordenação manual, garantir que a decisão seja baseada nas respostas de todos e reduzir o esquecimento através do evento oficial do Discord.

## User Stories

1. Como mestre da mesa, quero configurar o canal onde a sondagem será enviada, para que todos os jogadores vejam a mensagem no lugar certo.
2. Como mestre da mesa, quero configurar o canal onde o resultado será publicado, para separar sondagem do anúncio final.
3. Como mestre da mesa, quero configurar o dia e o horário em que a sondagem será enviada, para que ela se encaixe na rotina da minha mesa.
4. Como mestre da mesa, quero configurar a data e o horário limite para respostas, para controlar quando a sondagem será fechada.
5. Como jogador, quero clicar em um botão na mensagem para abrir um modal, para informar minha disponibilidade de forma clara.
6. Como jogador, quero selecionar vários dias da semana ao mesmo tempo no modal, para indicar toda minha disponibilidade de uma vez.
7. Como jogador, quero confirmar minha resposta no modal, para saber que ela foi registrada.
8. Como jogador, quero poder alterar minha resposta antes do fechamento da sondagem, para corrigir enganos.
9. Como jogador, quero visualizar quais dias eu marquei após confirmar, para ter certeza do que enviei.
10. Como jogador, quero receber a mensagem de sondagem no dia/hora configurado, para saber quando responder.
11. Como mestre da mesa, quero que a votação seja fechada automaticamente na data/hora limite configurada, para não depender de ação manual.
12. Como mestre da mesa, quero que o bot escolha o dia em que todos os jogadores responderam disponíveis, para garantir presença completa na sessão.
13. Como mestre da mesa, quero uma regra clara para empates, para evitar discussões sobre qual dia foi escolhido.
14. Como mestre da mesa, quero ser informado quando não houver consenso, para que eu possa intervir e decidir manualmente.
15. Como mestre da mesa, quero que, em caso de falta de consenso, o bot mostre os dias com maior adesão, para facilitar minha decisão.
16. Como mestre da mesa, quero que o bot crie automaticamente um evento do Discord no dia escolhido, para que todos recebam notificação oficial.
17. Como jogador, quero receber a notificação do evento criado pelo Discord, para não esquecer da sessão.
18. Como mestre da mesa, quero poder configurar o horário do evento, para que reflita o horário real da minha mesa.
19. Como administrador do bot, quero que as configurações e respostas sejam persistidas em banco de dados, para que nada se perca ao reiniciar o bot.
20. Como mestre da mesa, quero poder acionar manualmente uma sondagem fora do horário programado, para cobrir sessões especiais ou reposições.
21. Como mestre da mesa, quero que apenas membros do servidor possam responder à sondagem, para evitar respostas de pessoas de fora.

## Implementation Decisions

- **Uma guilda = uma mesa de RPG**. Não haverá suporte a múltiplas campanhas independentes dentro da mesma guilda nesta versão.
- **Agendamento configurável**: o mestre define o dia/horário de envio da sondagem e a data/hora limite para respostas, ambos com timezone configurável (padrão America/Sao_Paulo).
- **Interação por modal**: a mensagem de sondagem contém um único botão que abre um modal com um select de múltipla escolha contendo os dias da semana.
- **Respostas mutáveis**: cada jogador pode submeter sua resposta várias vezes antes do fechamento; a última resposta válida prevalece.
- **Cálculo do dia vencedor**:
  - Consideram-se apenas dias em que todos os jogadores que responderam marcaram disponibilidade.
  - Se houver exatamente um dia com 100% de adesão, ele é escolhido.
  - Se houver empate entre dias com 100% de adesão, escolhe-se o primeiro dia da semana entre os empatados.
  - Se nenhum dia tiver 100% de adesão, o bot publica uma mensagem de "sem consenso" com os dias de maior adesão.
- **Evento do Discord**: ao definir o dia, o bot cria um Guild Scheduled Event na guilda, no dia e horário escolhidos pelo mestre.
- **Persistência**: configurações da guilda, sondagens em andamento/fechadas e respostas dos jogadores são armazenadas no PostgreSQL via Prisma.
- **Configuração**: canais de sondagem e de resultado, dia/hora de envio, data/hora limite, timezone e horário do evento são configurados por comando slash restrito a administradores/mestres.
- **Eligibility**: qualquer membro do servidor pode responder; não há lista fechada de jogadores.
- **Idempotência**: o mecanismo de envio da sondagem deve evitar criar mensagens duplicadas caso o job de agendamento execute mais de uma vez no mesmo período.

## Testing Decisions

- Testes devem focar em comportamento externo, não em detalhes de implementação.
- Módulos a serem testados:
  - Motor de decisão do dia vencedor (cenários: consenso único, empate, sem consenso, respostas parciais).
  - Parser/validador de horários e timezone do agendamento.
  - Criador de evento do Discord (com cliente mockado).
  - Registro e sobrescrita de respostas de jogadores.
- Não serão testados detalhes visuais do Discord (renderização de modals, emojis, embeds).
- Este será o primeiro conjunto de testes do projeto, pois atualmente não existem testes no repositório.

## Out of Scope

- Suporte a múltiplas campanhas ou mesas dentro de uma mesma guilda.
- Integração com calendários externos (Google Calendar, Outlook etc.).
- Envio de lembretes por DM.
- Histórico estatístico de disponibilidade ao longo do tempo.
- Sistema de justificativa de ausência.
- Interface web ou painel de configuração.
- Suporte a múltiplos timezones diferentes por guilda.

## Further Notes

- O projeto utiliza `@constatic/base` para registro automático de comandos, eventos e responders; novos componentes devem seguir esse padrão.
- O schema do Prisma existente (`Guild`, `Member`, `GuildChannel`) deve ser estendido para armazenar configurações da mesa, incluindo dia/hora de envio, data/hora limite, timezone e horário do evento, além de sondagens semanais e respostas.
- Deve-se considerar a limpeza periódica de sondagens e respostas antigas para evitar crescimento desnecessário do banco.
- O agendador deve reagir a mudanças de configuração sem exigir reinício do bot.
- O bot deve lidar com falhas silenciosas no envio de mensagens ou criação de eventos, logando o erro sem quebrar o ciclo seguinte.
