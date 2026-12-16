# Suposições em aberto

Cada item aqui é uma decisão tomada sem informação confirmada. Revise antes de produção.

| # | Suposição | Impacto se estiver errada | Onde está no código |
|---|---|---|---|
| A1 | **As plataformas da operação (conta do jogador, pagamentos, cassino, sportsbook) são desconhecidas.** Toda integração passa por um adaptador que converte o payload nativo para o contrato canônico. Hoje só existe o adaptador `generic` (a fonte já envia eventos canônicos). | Cada plataforma real exige um adaptador novo; o resto do sistema não muda. | `packages/core/src/adapters` |
| A2 | Os eventos chegam por API HTTP. CDC (Debezium lendo réplica do banco) é o caminho recomendado depois, publicando direto no mesmo tópico Kafka. | Se só houver CDC, a API vira opcional. | `apps/api` |
| A3 | O id de transação é único por marca e tipo de evento, e um rollback usa o mesmo `type` do evento original. | Se a plataforma reutilizar ids, a deduplicação descarta eventos legítimos. | `processed_events` |
| A4 | Valores monetários chegam na moeda da marca (MXN). Agregados do perfil não convertem moeda. | Multimoeda exigiria conversão na ingestão. | `apps/worker/src/process.ts` |
| A5 | Até alguns milhões de jogadores por marca; volume de pico ainda desconhecido. 12 partições no tópico de eventos. | Mais volume pede mais partições e réplicas do worker. | `KAFKA_PARTITIONS` |
| A6 | Rollback reverte contagens e totais, mas não as datas (`last_deposit_at` etc.). | Segmentos por "último depósito" podem considerar um depósito estornado. | `applyAggregates` |
| A7 | PII (email, telefone) fica em tabela separada, sem criptografia em nível de aplicação nesta fase; criptografia em repouso fica a cargo da infraestrutura. | A LFPDPPP pode exigir controles mais fortes; criptografia de aplicação está no backlog. | `player_contacts` |
