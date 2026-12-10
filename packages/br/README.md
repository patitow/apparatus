# @patitow/br

Utilitários do Brasil, sem dependências e sem nada de servidor (roda em Node, navegador e React Native).
Também pode ser copiado para o seu projeto: `npx @patitow/apparatus add br`.

```ts
import {
  Money,
  isValidCpf,
  isValidCnpj,
  normalizeBrPhone,
  todayInRecife,
  redact,
} from "@patitow/br";

isValidCpf("529.982.247-25"); // true
isValidCnpj("12.ABC.345/01DE-35"); // true (CNPJ alfanumérico)
normalizeBrPhone("(81) 99999-8888")?.e164; // "+5581999998888"

Money.fromCents(1000).split(3).map(String); // ["R$ 3,34", "R$ 3,33", "R$ 3,33"]
Money.fromGatewayNumber(24.9).toNumber(); // 2490 (Asaas -> centavos)
Money.fromCents(2490).toDecimalString(); // "24.90"
Money.parseBRL("R$ 1.234,56")?.toNumber(); // 123456

todayInRecife(); // "2026-12-10" (data civil em America/Recife)
redact("erro para a@b.co cpf 529.982.247-25"); // "erro para [email] cpf [cpf]"
```

| Módulo   | Funções                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------- |
| `cpf`    | `isValidCpf`, `normalizeCpf`, `formatCpf`, `maskCpfInput`, `obscureCpf`                             |
| `cnpj`   | `isValidCnpj`, `normalizeCnpj`, `cleanCnpj`, `formatCnpj`, `maskCnpjInput`, `obscureCnpj`           |
| `phone`  | `normalizeBrPhone`, `formatBrPhone`, `obscureBrPhone`                                               |
| `money`  | `Money` (centavos, bigint por dentro), `formatBRL`, `parseBRL`                                      |
| `date`   | `todayInRecife`, `civilDate`, `diffInDays`, `addDays`, `isCivilDate`, `formatDateBR`, `parseDateBR` |
| `redact` | `redact`, `shortError`                                                                              |

Dinheiro: veja `docs/dinheiro.md` na raiz do repositório.
