# @patitow/payments-asaas

> **Aviso: pacote SOMENTE servidor.** Usa a chave secreta do Asaas. Nunca importe em código de
> navegador, React Native ou Client Component. O `exports` só expõe a condição `node`.
> Se copiar o código com a CLI, em Next.js ponha `import "server-only"` no topo do módulo que o usa.

Adaptador do Asaas v3 para [`@patitow/payments`](../payments): cliente `fetch` com timeout longo na
criação de assinatura, mapeamento de eventos e status, `findSubscriptions` antes de criar (sem
duplicata depois de timeout), estorno total e parcial, cancelamento, nota fiscal opcional,
`notificationDisabled` nos clientes e validação de ambiente de produção. Valores entram e saem em
centavos; a conversão para reais acontece só na borda, com `Money` de `@patitow/br`. Licença MIT.

```sh
pnpm add @patitow/payments-asaas
npx @patitow/apparatus add payments-asaas   # copia payments-asaas, payments e br
```

```ts
import {
  createAsaasGateway,
  createAsaasWebhookParser,
  validateAsaasEnv,
} from "@patitow/payments-asaas";

const env = validateAsaasEnv({ production, apiKey, baseUrl, webhookToken });
if (!env.ok) throw new Error(env.error.map((i) => i.message).join("; "));

const gateway = createAsaasGateway({ apiKey, baseUrl, userAgent: "meu-sistema" });
const webhook = createAsaasWebhookParser({ webhookToken });
```

Exemplo completo com Fastify e Next: [docs/pagamentos.md](../../docs/pagamentos.md).
