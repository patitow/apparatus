# Apparatus: guia para agentes e contribuidores

Monorepo pnpm de pacotes TypeScript pequenos (`packages/*`, escopo `@patitow`). Leia primeiro [docs/estrutura.md](docs/estrutura.md) e [docs/roadmap.md](docs/roadmap.md).

## Regras que não se negociam

- **Sem dado pessoal ou segredo** em código, testes, docs ou commits: nada de e-mail pessoal, CPF/CNPJ reais, chaves, tokens, nomes de clientes ou de projetos privados. Testes usam dados fictícios (`@exemplo.test`, IPs de documentação).
- **Nada de terceiros copiado.** Algoritmos públicos, código escrito do zero. Não inclua código de empregadores nem de clientes.
- **Dinheiro é inteiro em centavos** (`Money` do `@patitow/br`). Conversão para decimal só na borda do gateway.
- **Pacotes de servidor** (`payments`, `payments-asaas`) nunca são importados por pacote de cliente nem têm condição `browser`/`react-native` nos `exports`. O teste `packages/payments/test/server-only.test.ts` guarda isso.
- **Núcleo sem dependências.** `br` e `payments` não têm dependências de runtime; o que muda por projeto entra por porta (interface injetada).
- **Commits em português**, sem `Co-Authored-By` e sem assinatura de IA. Autor: `patitow` com o e-mail `noreply` do GitHub. Nunca trabalhar direto na `main`: branch e PR.
- **Nunca publicar no npm** sem o dono (exige login e 2FA dele).

## Comandos

```sh
pnpm install
pnpm run build           # tsc de cada pacote + empacota o registry da CLI
pnpm -r test             # node:test, rodando os .ts direto (Node 22.18+)
pnpm exec biome check .  # lint e formato
```

**Pegadinha:** em algumas máquinas o script `pnpm run lint` pode ser interceptado por um hook local e virar outro linter. Se falhar com "eslint not found", use `pnpm exec biome check .`. Na CI o script `lint` funciona normalmente.

`pnpm -r exec tsc --noEmit` falha no pacote `tsconfig` (não tem código): rode o typecheck por pacote ou use `pnpm run typecheck`.

## Convenções

- TypeScript estrito com `erasableSyntaxOnly`; imports relativos com `.ts` nos fontes (o build reescreve para `.js`; a CLI de cópia remove a extensão).
- Testes com `node:test`, sem framework. Peças sensíveis (store, lock, idempotência) vêm com **suíte de conformidade** reutilizável.
- `redact()` é a última barreira, não a única: prefira não logar o dado.
- Mudança que afeta versão: acrescente um changeset (`pnpm changeset`).
- Antes de extrair algo para pacote novo: ele precisa já aparecer em pelo menos 2 projetos reais (ver roadmap).
