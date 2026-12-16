# Arquitetura

Decisão do produto (dez/2026): stack completa desde o início — Kafka, Temporal, ClickHouse, Postgres e Redis —,
TypeScript ponta a ponta, tudo rodando localmente com docker-compose.

## Responsabilidades

| Componente | Papel | Status |
|---|---|---|
| Kafka | Barramento de eventos, particionado por jogador | entrega 1 |
| Postgres | Configuração, perfil e estado quente do jogador, ledger de idempotência | entrega 1 |
| ClickHouse | Histórico completo de eventos para segmentos comportamentais | entrega 1 (escrita) |
| Redis | Contadores de limite de envio por jogador e por marca | entrega 2 |
| Temporal | Execução durável das jornadas, campanhas programadas e recálculo de segmentos | entrega 4 |

## Princípio central

Toda mensagem sai por um único orquestrador de envio, que aplica opt-out, jogo responsável, REPEP,
janela de horário e limites antes do provedor. Nenhuma jornada ou envio manual fala direto com um provedor.

## Regras do orquestrador (ordem de avaliação)

Todas as regras que falham são registradas em `messages.block_reasons`, para o relatório dizer por que cada jogador não foi contatado.

| Regra | Marketing | Operacional |
|---|---|---|
| Canal pausado pela marca (botão de parada geral) | bloqueia | bloqueia |
| Jogo responsável ativo (autoexclusão, pausa) | bloqueia | — |
| Sem consentimento no canal | bloqueia | — |
| Contato no REPEP, descadastrado ou com reclamação | bloqueia | — |
| Marca sem permiso SEGOB configurado | bloqueia | — |
| Sem contato ou contato inválido (bounce) | bloqueia | bloqueia |
| Fora da janela no fuso do jogador | adia e reavalia tudo na hora do envio | — |
| Intervalo mínimo, limite por jogador, limite global da marca | bloqueia | — |

## Ordem das entregas

1. Fundação: ingestão, perfil, adaptadores
2. Orquestrador de envio com compliance mexicana e gateways plugáveis de email e SMS
3. Segmentação de estado e comportamental
4. Motor de jornadas no Temporal
5. Back office em espanhol (editor visual de jornadas, segmentos, templates)
6. Push, popup e inbox; bônus com limite diário de custo
7. Relatórios de campanha e custo de bônus
