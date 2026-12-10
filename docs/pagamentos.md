# Pagamentos: `@patitow/payments` e `@patitow/payments-asaas`

> **Os dois pacotes são SOMENTE servidor.** Eles lidam com chave de API, token de webhook e a
> decisão de liberar ou revogar acesso. Nada disso pode ir para o navegador ou para o app.

## O que tem em cada pacote

| Pacote                      | Dependências                       | Conteúdo                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@patitow/payments`         | nenhuma (nem `node:*`)             | porta do gateway, eventos normalizados, máquina de estados (`nextPaymentState`), reconciliação (`eventToConverge`), processador de webhook persistir-primeiro, idempotência de requisição com reserva, validação de ambiente, token em tempo constante, checagem de IP, portas (`WebhookEventStore`, `IdempotencyStore`, `JobLock`, `Clock`, `Logger`, `Result`) |
| `@patitow/payments/testing` | idem                               | suítes de conformidade das portas e implementações em memória (`InMemoryWebhookEventStore`, `InMemoryIdempotencyStore`, `InMemoryJobLock`, `ManualClock`, `MemoryLogger`)                                                                                                                                                                                        |
| `@patitow/payments-asaas`   | `@patitow/payments`, `@patitow/br` | cliente Asaas v3 (`fetch`), `createAsaasGateway`, `createAsaasWebhookParser`, `validateAsaasEnv`, mapeamento de eventos e status                                                                                                                                                                                                                                 |

Dois jeitos de usar, como o resto do Apparatus:

```sh
pnpm add @patitow/payments @patitow/payments-asaas
# ou copiar o código (vira seu):
npx @patitow/apparatus add payments-asaas   # copia br, payments e payments-asaas para src/lib/
```

Na cópia, os imports `@patitow/br/...` e `@patitow/payments` viram caminhos relativos
(`../br/money`, `../payments/index`), então o código copiado não depende de nenhum pacote.

## Dinheiro

Tudo em **centavos inteiros** (`amountCents: 2490`). O Asaas usa `number` em reais (`24.9`): a
conversão acontece só dentro do adaptador, com `Money.fromCents(n).toGatewayNumber()` na ida e
`Money.fromGatewayNumber(v).toNumber()` na volta. Valor com mais de 2 casas vindo do Asaas vira
`null` em vez de ser arredondado em silêncio. Ver [dinheiro.md](dinheiro.md).

## Arquitetura: portas e adaptadores

```
            seu app (regra de negócio: planos, acesso, financeiro)
               |  handlers por tipo de evento   |  chama o gateway
               v                                v
  +-------------------------------+   +---------------------------+
  | @patitow/payments (núcleo)    |   | PaymentGateway (porta)    |
  | createWebhookProcessor        |   | PaymentWebhookParser      |
  | nextPaymentState              |   +-------------^-------------+
  | runIdempotent                 |                 | implementa
  +---+-----------+---------+-----+   +-------------+-------------+
      | portas    |         |         | @patitow/payments-asaas   |
      v           v         v         | cliente fetch, mapeamento |
 WebhookEvent  Idempotency  JobLock   +---------------------------+
 Store         Store        Clock, Logger
      ^           ^         ^
      | você implementa (Postgres, Redis...) e prova com @patitow/payments/testing
```

- O núcleo não conhece banco, framework, relógio do sistema nem provedor.
- O adaptador conhece só o Asaas: nomes de campo, códigos de erro, telefone, valor em reais.
- O app escreve os handlers (o que fazer com um `PAID`) e implementa os stores. **Aplicar o evento
  é regra de negócio e fica no app.** O pacote dá a máquina de estados para isso ser idempotente.

## Fluxo do webhook (persistir primeiro)

```
Provedor             Rota HTTP (seu app)                 Store                  Worker / job
   |  POST evento        |                                  |                         |
   |-------------------->|                                  |                         |
   |                     | 1. authenticate(headers)         |                         |
   |                     |    token em tempo constante      |                         |
   |                     |    (+ IP opcional)  -> 401       |                         |
   |                     | 2. parse(body) -> PaymentEvent   |                         |
   |                     |    malformado -> 400; ignorado   |                         |
   |                     |    -> 200 sem gravar             |                         |
   |                     | 3. receive(): INSERT único por   |                         |
   |                     |    id do evento ---------------->| ON CONFLICT DO NOTHING  |
   |                     |    falha do banco -> 500         |                         |
   |                     |    (o provedor reenvia)          |                         |
   |   200 (gravado ou   |<---------------------------------|                         |
   |   duplicado)        |                                  |                         |
   |<--------------------|                                  |                         |
   |                     | 4. depois de responder:          |                         |
   |                     |    process(id) ---------------- >| claim (trava + ordem)   |
   |                     |                                  |-- handler(evento) ----->|
   |                     |                                  |   ok: processed         |
   |                     |                                  |   erro: attempts+1,     |
   |                     |                                  |   backoff 1,2,4..60 min |
   |                     |                                  |   limite: dead          |
   |                     |                                  |                         |
   |                     |   processDue() a cada minuto (com JobLock) pega o que venceu
   |                     |   reprocess(id) manual tira do dead; purge() apaga processados antigos
```

Por que nessa ordem:

- **Gravar antes de processar** com chave única no id do evento resolve a corrida de duas entregas
  simultâneas: só uma insere. Conferir com `SELECT` e gravar no fim deixa as duas passarem.
- **Responder 200 depois de gravar, não depois de processar**: falha no handler não vira erro HTTP
  (o provedor pausaria a fila depois de várias falhas); a nova tentativa é nossa, com backoff.
- **500 só quando nem gravar deu**: aí o provedor reenvia, que é o que queremos.
- Duplicata ainda `pending` (reentrega) devolve `shouldProcess: true`: chame
  `process(id, { force: true })` para tentar de novo sem esperar o backoff.
- **Trava com token** (`lockToken`): se o handler demorar mais que `lockMs`, outro worker assume e o
  atrasado não consegue gravar (`lost_lock`). Por isso o handler precisa ser idempotente.
- **Ordem por chave** (`orderKey`, padrão `charge:<id>`): o `PAID` de uma cobrança não passa na
  frente do `CREATED` dela que ainda está pendente.

## Máquina de estados

`nextPaymentState(estadoAtual, tipoDoEvento)` é pura e devolve `{ state, changed, outcome }`.
Só aplique efeitos (liberar acesso, lançar no financeiro) quando `outcome === "applied"`.

| Evento                  | De                                        | Para                                               |
| ----------------------- | ----------------------------------------- | -------------------------------------------------- |
| CREATED                 | (desconhecida)                            | PENDING                                            |
| PAID                    | desconhecida, PENDING, OVERDUE, CANCELLED | PAID (dinheiro recebido vence cancelamento local)  |
| OVERDUE                 | desconhecida, PENDING                     | OVERDUE                                            |
| REFUNDED                | PAID                                      | REFUNDED                                           |
| CHARGEBACK_REVERSED     | REFUNDED                                  | PAID                                               |
| UNDONE                  | PAID                                      | PENDING                                            |
| CANCELLED, CARD_REFUSED | desconhecida, PENDING, OVERDUE            | CANCELLED                                          |
| PARTIALLY_REFUNDED      | PAID                                      | PAID (`no_state_change`: só lançamento financeiro) |
| SUBSCRIPTION_ENDED      | qualquer                                  | igual (`not_applicable`: é da assinatura)          |

Outros resultados: `duplicate` (já estava no destino), `stale` (evento atrasado, ex. `OVERDUE` depois
de `PAID`) e `rejected` (transição proibida, ex. `CANCELLED` em cobrança paga; registre e investigue).

`eventToConverge(local, statusRemoto)` diz que evento sintético leva o estado local ao do provedor.
Use num job de reconciliação (`gateway.getCharge(id)` nas cobranças abertas) para cobrir webhook perdido.

## Idempotência de requisição

`runIdempotent({ store, key, fingerprint, run })` reserva a chave **antes** de executar
(`in_progress` com prazo), então dois POST simultâneos com a mesma `Idempotency-Key` não executam os
dois: o segundo recebe `busy` (responda 409 + `Retry-After`), e depois `replay` com a resposta
guardada. Resposta 5xx ou exceção soltam a reserva. Mesma chave com corpo diferente dá `mismatch`
(responda 422). Use `scopeIdempotencyKey({ principal, method, path, key })` para que a chave de um
usuário não sirva a outro.

## Como escrever um store em Postgres (ou outro banco)

O store Postgres concreto **fica fora desta fase** (ver "Fora desta fase"). O contrato está em
`ports.ts` e a suíte de conformidade prova a implementação. Esboço da tabela:

```sql
CREATE TABLE payment_webhook_events (
  id              text PRIMARY KEY,              -- id do evento no provedor
  provider        text NOT NULL,
  type            text NOT NULL,
  payload         jsonb NOT NULL,                -- evento normalizado; nunca dados de cartão
  order_key       text,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processed','dead')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL,
  locked_until    timestamptz,
  lock_token      text,
  last_error      text,
  received_at     timestamptz NOT NULL,
  processed_at    timestamptz
);
CREATE INDEX ON payment_webhook_events (status, next_attempt_at);
CREATE INDEX ON payment_webhook_events (order_key, received_at, id) WHERE status = 'pending';
```

Mapeamento dos métodos:

| Método           | SQL                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `insertIfAbsent` | `INSERT ... ON CONFLICT (id) DO NOTHING RETURNING *`; sem linha devolvida, `SELECT` por id e `inserted: false`                                                                                                                                                                                                                                                                             |
| `claim`          | um `UPDATE ... SET locked_until = $lockUntil, lock_token = $token WHERE id = $id AND status = 'pending' AND (locked_until IS NULL OR locked_until <= $now) AND ($ignoreBackoff OR next_attempt_at <= $now) AND NOT EXISTS (SELECT 1 FROM payment_webhook_events p WHERE p.order_key = e.order_key AND p.status = 'pending' AND (p.received_at, p.id) < (e.received_at, e.id)) RETURNING *` |
| `markProcessed`  | `UPDATE ... SET status = 'processed', processed_at = $at, locked_until = NULL, lock_token = NULL, last_error = NULL WHERE id = $id AND status = 'pending' AND lock_token = $token`                                                                                                                                                                                                         |
| `markFailed`     | igual, com `status = CASE WHEN $dead THEN 'dead' ELSE 'pending' END`, `attempts`, `last_error`, `next_attempt_at`                                                                                                                                                                                                                                                                          |
| `listDue`        | `SELECT id ... WHERE status = 'pending' AND next_attempt_at <= $now ORDER BY received_at, id LIMIT $n`                                                                                                                                                                                                                                                                                     |
| `reset`          | `UPDATE ... SET status = 'pending', attempts = 0, next_attempt_at = $now, locked_until = NULL, lock_token = NULL, processed_at = NULL WHERE id = $id AND (status = 'dead' OR ($includeProcessed AND status = 'processed'))`                                                                                                                                                                |
| `purgeProcessed` | `DELETE ... WHERE status = 'processed' AND processed_at < $before`                                                                                                                                                                                                                                                                                                                         |

Atenção: o `claim` tem uma janela entre o `NOT EXISTS` e o `UPDATE` em `READ COMMITTED` se dois
eventos da mesma chave forem reservados ao mesmo tempo. Para ordem estrita, faça o `claim` dentro de
`pg_advisory_xact_lock(hashtext(order_key))` ou rode um worker por vez (`JobLock`).

`IdempotencyStore`: tabela `idempotency_keys (key text PRIMARY KEY, state, token, fingerprint,
lease_until, expires_at, status_code, response jsonb)`; `reserve` = `INSERT ... ON CONFLICT DO
NOTHING` e, se não inseriu, `UPDATE ... WHERE key = $k AND ((state = 'in_progress' AND lease_until
<= $now) OR (state = 'completed' AND expires_at <= $now)) RETURNING` para assumir; senão leia a linha
e devolva `replay`/`busy`/`mismatch`. `JobLock` = `pg_try_advisory_lock(hashtext($name))` numa
conexão dedicada, com `pg_advisory_unlock` no `finally`.

Prove a implementação com o kit (qualquer runner):

```ts
import { test } from "node:test";
import {
  runWebhookEventStoreConformance,
  runIdempotencyStoreConformance,
} from "@patitow/payments/testing";

runWebhookEventStoreConformance({
  test,
  createStore: async () => {
    await sql`TRUNCATE payment_webhook_events`;
    return createPgWebhookEventStore(sql);
  },
});
```

A suíte cobre gravação única concorrente, `claim` concorrente com um vencedor só, trava vencida,
backoff, ordem por chave, token do dono, `dead`, `listDue`, `reset` e `purge`.

## Regras client × servidor

1. Estes pacotes têm `"apparatus": { "runtime": "server" }` no `package.json` e o `exports` só
   expõe a condição `node` (sem `browser`, `react-native` nem `default`). Um bundler de cliente não
   resolve o pacote: o build quebra em vez de vazar código. (A condição `@patitow/source` aponta para
   o `.ts` e só existe para os testes do monorepo; nenhum bundler a usa por padrão.)
2. O README de cada um começa com o aviso "SOMENTE servidor".
3. O teste `packages/payments/test/server-only.test.ts` falha se algum pacote que não é de servidor
   depender ou importar um pacote de servidor, se o `exports` ganhar condição de cliente, ou se o
   núcleo ganhar dependência.
4. Código copiado pela CLI não tem `exports`: em Next.js ponha `import "server-only"` no módulo que
   usa o gateway. A CLI avisa ao copiar.
5. O cliente pode conhecer os **tipos** de status para a UI, mas quem decide liberar acesso é o
   servidor, a partir do webhook ou da reconciliação. Nunca a partir de um "pagou" vindo da tela.

## Exemplo mínimo: Fastify

```ts
import Fastify from "fastify";
import {
  createWebhookProcessor,
  nextPaymentState,
  paymentEventOrderKey,
  type PaymentEvent,
} from "@patitow/payments";
import { createAsaasWebhookParser, validateAsaasEnv } from "@patitow/payments-asaas";

const env = validateAsaasEnv({
  production: process.env.NODE_ENV === "production",
  apiKey: process.env.ASAAS_API_KEY,
  baseUrl: process.env.ASAAS_BASE_URL,
  webhookToken: process.env.ASAAS_WEBHOOK_TOKEN,
});
if (!env.ok) throw new Error(env.error.map((i) => i.message).join("; "));

const app = Fastify({ logger: true });
const parser = createAsaasWebhookParser({ webhookToken: process.env.ASAAS_WEBHOOK_TOKEN ?? "" });

const applyPayment = async (e: PaymentEvent) => {
  const current = await charges.state(e.chargeId); // seu repositório
  const t = nextPaymentState(current, e.kind);
  if (t.outcome === "applied") await charges.apply(e, t.state); // efeitos numa transação
};

const processor = createWebhookProcessor<PaymentEvent>({
  store: pgWebhookStore, // sua implementação (passa na suíte de conformidade)
  lock: pgJobLock,
  logger: app.log,
  handlers: {
    PAID: applyPayment,
    OVERDUE: applyPayment,
    REFUNDED: applyPayment,
    CANCELLED: applyPayment,
  },
});

app.post("/webhooks/asaas", async (req, reply) => {
  if (!parser.authenticate(req.headers)) return reply.code(401).send();
  let parsed;
  try {
    parsed = parser.parse(req.body);
  } catch {
    return reply.code(400).send();
  }
  if (!parsed) return reply.send({ received: true, ignored: true });
  const r = await processor.receive({
    id: parsed.id,
    provider: "asaas",
    type: parsed.event.kind,
    payload: parsed.event,
    orderKey: paymentEventOrderKey(parsed.event),
  });
  if (!r.ok) return reply.code(r.error.code === "store_unavailable" ? 500 : 400).send();
  reply.send({ received: true, duplicate: r.value.duplicate });
  // Depois de responder: não segura o provedor esperando o handler.
  if (r.value.shouldProcess) void processor.process(r.value.id, { force: r.value.duplicate });
});

setInterval(() => void processor.processDue(), 60_000).unref();
```

## Exemplo mínimo: Next.js (App Router, runtime Node)

```ts
// app/api/webhooks/asaas/route.ts
import "server-only";
import { after } from "next/server";
import { paymentEventOrderKey } from "@patitow/payments";
import { parser, processor } from "@/server/payments"; // mesmo setup do exemplo acima

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!parser.authenticate(Object.fromEntries(req.headers)))
    return new Response(null, { status: 401 });
  const body = await req.json().catch(() => null);
  let parsed;
  try {
    parsed = parser.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!parsed) return Response.json({ received: true, ignored: true });
  const r = await processor.receive({
    id: parsed.id,
    provider: "asaas",
    type: parsed.event.kind,
    payload: parsed.event,
    orderKey: paymentEventOrderKey(parsed.event),
  });
  if (!r.ok)
    return new Response(null, { status: r.error.code === "store_unavailable" ? 500 : 400 });
  if (r.value.shouldProcess)
    after(() => processor.process(r.value.id, { force: r.value.duplicate }));
  return Response.json({ received: true, duplicate: r.value.duplicate });
}
```

O `processDue` vai num cron (rota protegida por segredo ou serviço de cron), já que função serverless
não mantém `setInterval`.

## Adaptador Asaas: comportamento

- Header `access_token` e `User-Agent` (o Asaas exige); GET sem corpo; sem seguir redirect.
- Timeout de 15 s; **60 s** na criação de assinatura e de cobrança de cartão.
- `createSubscription` exige `externalReference`, consulta `findSubscriptions` antes de criar e, se
  der timeout ou queda, consulta de novo: devolve `{ id, reused: true }` em vez de criar outra.
- `cancelCharge`/`cancelSubscription`: 404 conta como sucesso (já removida).
- `refundCharge(id)` estorno total; `refundCharge(id, centavos)` parcial. O efeito local vem pelo webhook.
- Clientes criados com `notificationDisabled: true` (o aviso de cobrança é do seu sistema; passe
  `notificationDisabled: false` para o Asaas notificar). Telefone vai em `mobilePhone` ou `phone`.
- Nota fiscal: `invoiceSettings` nas opções aplica a configuração em toda assinatura criada (POST e,
  se já existir, PUT); `configureInvoice` faz o mesmo sob demanda.
- Erros viram `PaymentGatewayError` com `reason` genérico (`invalid_request`, `unauthorized`,
  `not_found`, `rejected`, `unavailable`, `timeout`, `invalid_response`), `correlationId` e os códigos
  do Asaas em `providerCodes`. A descrição do Asaas não é copiada (pode ecoar dado pessoal).
- Webhook: token no header `asaas-access-token`, comparado em tempo constante. Dados de cartão do
  payload nunca entram no evento normalizado.
- `validateAsaasEnv`: em produção exige chave `$aact_prod_`, host `api.asaas.com` em https e token de
  webhook com 32+ caracteres; fora de produção recusa chave e URL de ambientes diferentes.

## Fora desta fase

- **Store Postgres concreto** (`WebhookEventStore`, `IdempotencyStore`, `JobLock`): só o contrato, o
  esboço acima e a suíte de conformidade. Ele entra com o pacote `@patitow/pg`, com testes contra
  Postgres de serviço na CI.
- Adaptadores Fastify/Next prontos (plugin, route handler): os exemplos acima são para copiar.
- Outros provedores (Stripe, Mercado Pago) e testes contra o sandbox real do Asaas.
- `remoteIp` e dados do titular para cartão sem token; checkout transparente.
- Job de reconciliação pronto (a função pura `eventToConverge` existe).
- Publicação no npm.
