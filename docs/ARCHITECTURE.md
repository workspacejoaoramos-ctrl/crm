# Arquitetura

Decisão do produto (dez/2026): stack completa desde o início — Kafka, Temporal, ClickHouse, Postgres e Redis —,
TypeScript ponta a ponta, tudo rodando localmente com docker-compose.

## Responsabilidades

| Componente | Papel | Status |
|---|---|---|
| Kafka | Barramento de eventos, particionado por jogador | entrega 1 |
| Postgres | Configuração, perfil e estado quente do jogador, ledger de idempotência | entrega 1 |
| ClickHouse | Histórico completo de eventos para segmentos comportamentais | entrega 1 (escrita) |
| Redis | Contadores de limite de envio, deduplicação de envio, presença online | entrega 2 |
| Temporal | Execução durável das jornadas (esperas de dias, esperar evento com prazo) | entrega 4 |

## Princípio central

Toda mensagem sai por um único orquestrador de envio, que aplica opt-out, jogo responsável, REPEP,
janela de horário e limites antes do provedor. Nenhuma jornada ou envio manual fala direto com um provedor.

## Ordem das entregas

1. Fundação: ingestão, perfil, adaptadores (este PR)
2. Orquestrador de envio com compliance mexicana e gateways plugáveis de email e SMS
3. Segmentação de estado e comportamental
4. Motor de jornadas no Temporal
5. Back office em espanhol (editor visual de jornadas, segmentos, templates)
6. Push, popup e inbox; bônus com limite diário de custo
7. Relatórios de campanha e custo de bônus
