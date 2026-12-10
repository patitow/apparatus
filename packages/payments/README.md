# @patitow/payments

> **Aviso: pacote SOMENTE servidor.** Nunca importe em código de navegador, React Native ou
> Client Component. O `exports` só expõe a condição `node` (bundlers de cliente não resolvem).
> Se copiar o código com a CLI, em Next.js ponha `import "server-only"` no topo do módulo que o usa.

Núcleo de pagamentos sem dependências e sem banco: porta do gateway, eventos normalizados,
máquina de estados de cobrança, inbox de webhook persistir-primeiro e kit de conformidade das portas.
Dinheiro sempre em **centavos inteiros**. Licença MIT.

```sh
pnpm add @patitow/payments            # npm
npx @patitow/apparatus add payments   # ou copie o código (modelo shadcn)
```

```ts
import { createWebhookProcessor, nextPaymentState, constantTimeEqual } from "@patitow/payments";
import { runWebhookEventStoreConformance } from "@patitow/payments/testing";
```

| Exporta                                                                         | O que é                                                                                                  |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `createWebhookProcessor`                                                        | gravar (único por id) -> responder 200 -> processar; backoff, `dead`, `reprocess`, `processDue`, `purge` |
| `nextPaymentState`, `eventToConverge`                                           | transições puras e idempotentes; reconciliação com o provedor                                            |
| `PaymentGateway`, `PaymentWebhookParser`, `PaymentEvent`                        | portas e tipos que os adaptadores implementam                                                            |
| `WebhookEventStore`, `IdempotencyStore`, `JobLock`, `Clock`, `Logger`, `Result` | portas injetadas                                                                                         |
| `runIdempotent`, `scopeIdempotencyKey`                                          | Idempotency-Key com reserva antes de executar                                                            |
| `validateGatewayEnv`                                                            | chave/URL de produção vs sandbox e token mínimo, função pura                                             |
| `constantTimeEqual`, `isSourceIpAllowed`                                        | token do webhook em tempo constante; IP de origem (exato ou CIDR IPv4)                                   |
| `@patitow/payments/testing`                                                     | suítes de conformidade das portas e implementações em memória                                            |

Guia completo, diagrama do fluxo e como escrever um store Postgres: [docs/pagamentos.md](../../docs/pagamentos.md).
