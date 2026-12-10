# Apparatus

Pacotes pequenos e sem dependências para projetos TypeScript. `br` roda em Node, navegador e React Native; os pacotes de pagamento são só de servidor. Licença MIT.

Pacotes hoje:

| Pacote                    | O que tem                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `@patitow/br`             | CPF/CNPJ (inclui CNPJ alfanumérico), telefone BR (E.164), dinheiro BRL em centavos, data civil de Recife, `redact()` para logs       |
| `@patitow/payments`       | **SOMENTE servidor.** Núcleo de pagamentos: porta do gateway, estados de cobrança, inbox de webhook persistir-primeiro, conformidade |
| `@patitow/payments-asaas` | **SOMENTE servidor.** Adaptador Asaas v3 para `@patitow/payments`                                                                    |
| `@patitow/apparatus`      | CLI mínima: `apparatus add br` copia o código-fonte para o seu projeto                                                               |
| `@patitow/tsconfig`       | `tsconfig` base estrito                                                                                                              |

## Dois jeitos de usar

### 1. Copiar o código (estilo shadcn): o código passa a ser seu

```sh
# dentro do seu projeto, usando este repositório
node /caminho/apparatus/packages/apparatus/bin/apparatus.mjs add br
# ou, sem clonar: npx @patitow/apparatus add br
```

Copia os arquivos `.ts` para `src/lib/br/` (mude com `--dir`). Sem dependência nenhuma, sem amarra: edite à vontade.
Os imports relativos perdem o `.ts` (use `--keep-ext` para manter). Não sobrescreve sem `--force`; `--dry-run` só mostra.
`apparatus list` mostra o que existe. O registry é o arquivo [`registry.json`](registry.json).

### 2. Instalar do npm

```sh
pnpm add @patitow/br
```

```ts
import { Money, isValidCpf, todayInRecife, redact } from "@patitow/br";
```

Cada pacote é ESM, tem `exports` e tipos, e também expõe subcaminhos (`@patitow/br/cpf`, `@patitow/br/money` etc.).

Os dois caminhos usam exatamente o mesmo código-fonte (`packages/br/src`).

## Regra client/servidor

- **Contratos e validação pura** (schemas, tipos, CPF/CNPJ, formatação) podem ir para os dois lados. Não têm segredo.
- **Pacotes de servidor** (cripto, banco, gateway de pagamento, chaves) nunca entram no bundle do cliente. Ofuscar JS no cliente não protege nada; o que protege é a lógica sensível rodar só no servidor.
- Validar no cliente é só UX. O servidor valida de novo, sempre.
- `@patitow/br` **não tem nada de servidor**: sem `node:*`, sem I/O, sem dependências. Roda em Node, navegador e React Native.
- `@patitow/payments` e `@patitow/payments-asaas` são **somente servidor**: o `exports` só tem a condição `node`, e um teste
  impede que pacotes de cliente os importem. Ver [`docs/pagamentos.md`](docs/pagamentos.md).

## Desenvolvimento

Monorepo com pnpm (`pnpm@10`, via corepack ou instalado). Node 22.18+ (os testes rodam TypeScript direto com `node:test`).

```sh
pnpm install
pnpm run typecheck
pnpm exec biome check .   # lint + formato (pnpm run lint faz o mesmo)
pnpm run test
pnpm run build
```

Versionamento com changesets (`pnpm changeset`). A CI está em `.github/workflows/ci.yml`.
Decisões e justificativas: [`docs/decisoes.md`](docs/decisoes.md). Dinheiro: [`docs/dinheiro.md`](docs/dinheiro.md).
Pagamentos: [`docs/pagamentos.md`](docs/pagamentos.md).
