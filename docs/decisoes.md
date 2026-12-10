# Decisões (F0 e F1)

Origem: estudo interno de libs compartilhadas (10/12/2026). Decisões de projeto:

1. **Modelo shadcn**: o código pode ser copiado para o repositório de quem usa (sem lock-in), e também instalado do npm. Cada pacote é autocontido, pequeno e sem dependências. O registry é `registry.json`; a CLI é `packages/apparatus`.
2. **Licença MIT.**
3. **Escopo `@patitow/*`** (a confirmar no npm antes da primeira publicação).
4. **Dinheiro**: inteiro em centavos no domínio e no banco, conversão explícita nas bordas. Ver [dinheiro.md](dinheiro.md).
5. Nenhum segredo e nenhum código de terceiros: tudo escrito do zero a partir de algoritmos públicos.

## Decisões de implementação

- **pnpm 10** já estava instalado (workspaces). `packageManager` fixado no `package.json` raiz.
- **TypeScript 7 (nativo) estrito** com `erasableSyntaxOnly`: o código só usa sintaxe que o Node apaga sozinho, então os testes rodam o `.ts` direto com `node --test`, sem `tsx` nem framework. Exige Node 22.18+ (ou 24).
- **Imports relativos com `.ts`** nos fontes (`./cpf.ts`). O build usa `rewriteRelativeImportExtensions` (vira `.js`) e `scripts/fix-dts.mjs` ajusta os `.d.ts`. A CLI de cópia remove a extensão por padrão.
- **ESM puro**, sem build CJS. `exports` com `types` e `default`. Sem `tsdown` ainda: `tsc` basta para pacotes de poucas centenas de linhas (o estudo sugeria `tsdown`; trocar quando houver bundling real).
- **Testes com `node:test`** em vez de vitest (o estudo sugeria vitest). Sem dependência de runner.
- **Biome** para lint e formato; changesets para versão.
- **Nomes em inglês** na API (`isValidCpf`, `normalizeBrPhone`, `Money`), documentação em português.
- **CNPJ alfanumérico** (IN RFB 2229/2024, vigente a partir de julho de 2026) suportado desde já: mesmo módulo 11, valor do caractere = código ASCII - 48. Verificado com o exemplo oficial `12.ABC.345/01DE-35`.
- **Fuso**: `todayInRecife()` usa `Intl` com `America/Recife` (sem depender do fuso da máquina) e datas civis são strings `yyyy-mm-dd` com aritmética em UTC puro. Fuso configurável em `civilDate(now, tz)`.
- **Telefone**: celular antigo de 8 dígitos (6 a 9 no início) ganha o nono dígito; DDD é validado contra a lista da Anatel.
- **redact()**: 11 dígitos soltos só viram `[cpf]` se tiverem pontuação ou verificadores válidos; senão podem ser telefone. É última barreira, não anonimização.

## Origem do código

Os algoritmos (CPF, CNPJ, E.164) são públicos e o código foi escrito do zero, sem copiar arquivos de outros projetos.

## Fora desta entrega

F2 em diante (`node-crypto`, `env`, `pg`, `payments`, CI/deploy), `tsdown`, `publint`/`attw`, cobertura mínima, matriz de TS 5/7, release por OIDC, shims nos apps, `server-only`/export conditions (não há pacote de servidor ainda).
