# Contrato de eventos

Todo evento, venha de onde vier, é convertido para este formato antes de entrar no CRM.
Fonte da verdade: `packages/core/src/events.ts`.

| Campo | Obrigatório | Descrição |
|---|---|---|
| `transactionId` | sim | Chave de idempotência, única por marca e tipo. Reenviar o mesmo evento não tem efeito. |
| `brand` | sim | Id da marca. Precisa ser a mesma marca da chave de API. |
| `playerId` | sim | Id do jogador na plataforma da operação. |
| `type` | sim | Um tipo core (abaixo) ou `custom.<nome>`. |
| `occurredAt` | sim | ISO 8601 com fuso, de preferência UTC com milissegundos. |
| `rollback` / `rollbackOf` | não | Estorno: `rollback: true` e o `transactionId` do original, com o mesmo `type`. |
| `amount` | em eventos monetários | `{ "value": 500, "currency": "MXN" }`. Moeda padrão MXN. |
| `properties` | não | Dados livres do evento; alguns tipos têm formato fixo. |
| `player` | não | Atualização de perfil: `email`, `phone` (E.164), `locale`, `timezone` (IANA), `country`, `birthDate`, `attributes`. |

## Tipos core

| Tipo | Monetário | `properties` |
|---|---|---|
| `player_registered`, `player_updated`, `login` | não | livre |
| `deposit`, `withdrawal` | sim | livre |
| `casino_bet`, `casino_win`, `sports_bet`, `sports_settlement` | sim | livre (ex.: `gameId`, `sport`) |
| `consent_changed` | não | `{ channel: email\|sms\|push\|popup\|inbox, granted, source }` |
| `responsible_gaming` | não | `{ status: self_exclusion\|cooling_off\|lifted, until? }` |

## Garantias

- **Ordem por jogador:** a chave Kafka é `brand:playerId`.
- **Idempotência:** `(brand, type, transactionId)`.
- **Fora de ordem:** perfil, consentimento e jogo responsável só são sobrescritos por eventos mais novos; um rollback que chega antes do original é respeitado.
- **Lote:** até 500 eventos por requisição; itens inválidos são recusados individualmente (resposta 202 com `rejected`).
