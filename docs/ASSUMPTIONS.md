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
| A8 | **O agregador de SMS mexicano ainda não foi escolhido** (a Twilio proíbe apostas no México). Existe um adaptador HTTP genérico; em desenvolvimento, SMS só são registrados em log. | É preciso um adaptador específico quando o agregador for contratado. | `packages/messaging/src/gateways/http-sms.ts` |
| A9 | Textos do rodapé legal (art. 9 do Reglamento) e a janela de envio (segunda a sábado, 8h–21h) seguem orientação de mercado. **Precisam ser validados por advogado de jogos no México.** | Mensagens não conformes. Ambos são configuráveis por marca, sem deploy. | `packages/messaging/src/footer.ts`, `brands.send_window` |
| A10 | Consentimento padrão é opt-in (marketing só para quem aceitou explicitamente). Marca pode mudar para opt-out. | Opt-in reduz alcance; opt-out aumenta risco sob a LFPDPPP. | `brands.consent_mode` |
| A11 | O REPEP cobre telefones (SMS). Emails são suprimidos por descadastro e reclamação. | Se o REPEP passar a incluir email, basta importar com `--channel email`. | `suppressions` |
| A12 | Envio é "no máximo uma vez": se o processo cair durante a chamada ao provedor, a mensagem fica `unknown` e não é reenviada. | Raras mensagens perdidas em vez de SMS duplicado. | `apps/dispatcher/src/dispatcher.ts` |
| A13 | Limites de frequência usam janelas fixas (por dia, por semana). Na virada da janela, um jogador pode receber até o dobro do limite em poucas horas. | Trocar por janela deslizante se isso incomodar. | `apps/dispatcher/src/caps.ts` |
| A14 | Push, popup e inbox ainda não têm gateway; o dispatcher bloqueia com `channel_not_supported`. | Entram na entrega 6. | `apps/dispatcher/src/gateways.ts` |
| A15 | **Sem dados reais nem integração com o back office da operação nesta fase** (decisão do produto, dez/2026). Os dados vêm do simulador (`apps/simulator`). | Ao integrar, só os adaptadores mudam. | `apps/simulator` |
| A16 | A autenticação do back office é um token único provisório (`ADMIN_TOKEN`). SSO, papéis, 2FA e log de auditoria ficam para antes do uso real. | Qualquer pessoa com o token tem acesso total. | `apps/api/src/admin/auth.ts` |
| A17 | Segmentos de atividade copiam a lista de jogadores do ClickHouse para tabelas temporárias no Postgres. Bom até alguns milhões de jogadores; acima disso, avaliar tudo no ClickHouse. | Recálculos lentos em bases muito grandes. | `packages/segments/src/evaluate.ts` |
| A18 | O worker de ingestão processa um evento por transação: cerca de 250 eventos/s por instância em desenvolvimento. Escala com réplicas (até o número de partições); agrupar eventos por jogador numa transação é a próxima otimização. | Atraso no perfil em picos (ex.: Liga MX). | `apps/worker/src/handler.ts` |
| A19 | **O motor de bônus da operação é desconhecido.** O CRM só pede "dar o bônus X ao jogador Y"; hoje um provedor simulado aprova tudo. O orçamento diário por nó e o bloqueio por jogo responsável já valem. | Ao integrar, só o provedor muda. | `apps/journeys/src/bonus.ts` |
| A20 | Webhooks de jornadas podem chamar qualquer URL configurada pelo analista. Antes de produção, restringir a uma lista de destinos permitidos (risco de SSRF). | Chamada a serviços internos. | `callWebhook` |
| A21 | "Entrada em segmento" é detectada no recálculo periódico (15 min). Se alguém recalcular o segmento manualmente, quem entrou nesse recálculo não dispara a jornada. | Entradas perdidas em casos raros. | `refreshSegmentEntryJourneys` |
| A22 | Pausar uma jornada impede novas entradas; quem já está dentro continua até o fim. | Para interromper envios em andamento, pausar o canal na marca. | `journeys.status` |
| A23 | Temporal roda no modo de desenvolvimento (SQLite) no docker-compose. Produção usa cluster próprio ou Temporal Cloud. | — | `docker-compose.yml` |
| A24 | O back office usa um token compartilhado (`ADMIN_TOKEN`), sem usuários, papéis nem trilha de auditoria por pessoa. Antes de produção: SSO e permissões (quem pode publicar jornada, mexer em bônus e no pie legal). | Qualquer pessoa com o token altera tudo. | `apps/web/src/lib/api.ts`, `apps/api/src/admin/auth.ts` |
| A25 | A interface é só desktop (a partir de 1280 px). Em telas menores ela funciona, mas o editor de jornadas fica apertado. | — | `apps/web` |
| A26 | O pie legal padrão e o horário de 08:00 a 21:00 são referência, não parecer jurídico. A tela avisa quando o horário sai desse intervalo. | Validar com assessor em jogos e sorteios. | `apps/web/src/pages/Settings.tsx` |
