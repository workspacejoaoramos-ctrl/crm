# CRM

CRM no-code para uma operação de apostas regulada no México: ingestão de eventos, perfil do jogador,
segmentação, jornadas visuais e envio multicanal com compliance mexicana embutida no motor.

> Código e documentação técnica em inglês/português; interface do back office e conteúdo para o jogador em espanhol (es-MX).

## Arquitetura

```
plataformas ──► API de ingestão ──► Kafka (crm.events.v1, chave brand:playerId)
 (adaptadores)       │                     │
                     │                     ▼
                Postgres (chaves)    worker de ingestão ──► Postgres: perfil, consentimento, jogo responsável
                                           │               (idempotente, tolera fora de ordem e rollback)
                                           ├──► ClickHouse: histórico completo de eventos (segmentos comportamentais)
                                           └──► Kafka DLQ (crm.events.dlq.v1): eventos inválidos

jornadas / API ──► Kafka (crm.send.v1) ──► dispatcher ──► regras de compliance ──► limites (Redis) ──► rodapé legal ──► provedor
                                                │
                                                └──► Postgres: cada envio, bloqueio (com motivo) ou adiamento
```

Segmentação: condições de perfil (Postgres) e de atividade em janela de tempo (ClickHouse), combinadas em grupos E/OU
com até 10 níveis; associação materializada em `segment_members`, com quem entrou e quem saiu a cada recálculo.

Jornadas: cada jogador numa jornada é uma execução durável no Temporal (esperas de dias, "esperar evento com prazo",
divisão A/B com grupo de controle, condição de perfil, etiquetas, webhook, bônus com orçamento diário, conversão).
Os gatilhos leem `crm.events.processed.v1`, publicado pelo worker de ingestão depois de aplicar o evento ao perfil,
e todo envio passa pelo dispatcher. A interface do Temporal fica em http://localhost:8233.

Próxima entrega: front end do back office.
Detalhes em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), suposições em [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md)
e o contrato de eventos em [docs/EVENTS.md](docs/EVENTS.md).

## Rodar localmente

Requisitos: Docker com Compose. Para desenvolver fora dos containers: Node 22 e pnpm 10.

```bash
docker compose up -d --build
# cria a marca e imprime uma chave de API
docker compose run --rm api node apps/api/dist/create-key.js marca-mx "Marca MX"
# marketing só sai com o número do permiso SEGOB configurado
docker compose exec postgres psql -U crm -c "UPDATE brands SET segob_permit = '<permiso>' WHERE id = 'marca-mx'"

curl -X POST localhost:3000/v1/events \
  -H "x-api-key: <chave>" -H "content-type: application/json" \
  -d '{"transactionId":"dep-1","brand":"marca-mx","playerId":"p-1","type":"deposit",
       "occurredAt":"2026-12-16T02:00:00.000Z","amount":{"value":500}}'
```

Enviar uma mensagem (passa por todas as regras; emails aparecem no Mailpit em http://localhost:8025):

```bash
curl -X POST localhost:3000/v1/messages -H "x-api-key: <chave>" -H "content-type: application/json" \
  -d '{"idempotencyKey":"teste-1","brand":"marca-mx","playerId":"p-1","channel":"email","category":"marketing",
       "content":{"subject":"Hola {{ player.firstName }}","text":"Tu bono te espera"}}'
```

Dados simulados (as plataformas reais ainda não estão integradas): jogadores fictícios com cadastro, consentimentos,
depósitos, apostas, estornos e autoexclusões, enviados pela API de ingestão real.

```bash
docker compose run --rm api node apps/simulator/dist/main.js --players 2000 --api http://api:3000 --key <chave>
```

Back office (interface em es-MX): http://localhost:8080 depois do `docker compose up`. Para desenvolver a interface com
recarga automática, rode `pnpm --filter @crm/web dev` (http://localhost:5173, usa a API em `localhost:3000`; outra
URL via `API_URL`). Telas: jornadas com editor visual e contadores ao vivo, segmentos com prévia do público,
jogadores (perfil, consentimentos, mensagens), envios e bloqueios, e regras de marca e cumprimento.

API do back office (autenticação provisória por token, `ADMIN_TOKEN`; SSO fica para depois):

```bash
curl -H "authorization: Bearer dev-admin-token" localhost:3000/admin/v1/brands/marca-mx/segments
```

Importar o REPEP (um telefone por linha, substitui a importação anterior):

```bash
docker compose run --rm -v $PWD/repep.csv:/repep.csv dispatcher node apps/dispatcher/dist/import-suppressions.js /repep.csv --source repep --channel sms
```

## Testes

Os testes de integração usam Postgres, Redis e ClickHouse reais, e o servidor de testes do Temporal (baixado automaticamente, ou `TEMPORAL_TEST_SERVER_PATH`) (`TEST_DATABASE_URL`, padrão `postgres://crm:crm@localhost:5432/crm_test`;
`TEST_REDIS_URL`, padrão `redis://localhost:6379/15`).

```bash
docker compose up -d postgres redis clickhouse
docker compose exec postgres createdb -U crm crm_test
pnpm install && pnpm build && pnpm test
```

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `packages/core` | Contrato canônico de eventos (zod) e camada de adaptadores de plataforma |
| `packages/db` | Postgres, ClickHouse e migrações |
| `packages/bus` | Kafka: tópicos, produtor idempotente |
| `apps/api` | API HTTP de ingestão |
| `apps/worker` | Consumidor que aplica eventos ao perfil e grava o histórico |
| `packages/messaging` | Regras de compliance, janela de envio, rodapé legal, templates Liquid, gateways |
| `apps/dispatcher` | Orquestrador de envio: único componente que fala com provedores |
| `packages/segments` | Definição, compilação e avaliação de segmentos |
| `apps/simulator` | Gerador de dados fictícios da operação |
| `packages/journeys` | Definição, validação e catálogo de nós das jornadas; agendas do Temporal |
| `apps/journeys` | Worker do Temporal (interpretador de jornadas) e consumidor de gatilhos |
| `apps/web` | Back office em React (es-MX): jornadas (React Flow), segmentos, jogadores, envios, marca |
