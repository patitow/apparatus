# Dinheiro: inteiro em centavos

## Regra

No domínio e no banco, dinheiro é **inteiro em centavos** (minor units). Nunca `float`, nunca `numeric` calculado em JS como `number`.
A conversão para outro formato acontece **só na borda** (gateway, tela), de forma explícita.

## Por que

- `0.1 + 0.2 !== 0.3` em ponto flutuante. Em cobrança, 1 centavo de diferença quebra conciliação e vira ticket.
- Inteiro soma, compara e ordena sem arredondar. Fica exato até 2^53 centavos (cerca de R$ 90 trilhões) em `number`; `Money` usa `bigint` por dentro e não perde nada nem acima disso.
- O código dos projetos hoje mistura três representações: string decimal (`"147.00"`), centavos inteiros e `number` em reais (`24.90`). Uma só no domínio elimina a classe inteira de bug "qual unidade é esse número?".
- Divisão e rateio têm regra própria (abaixo), em vez de `valor / 3` com float.

## No banco

- Coluna `integer` só vai até R$ 21,4 milhões (2^31 centavos). Para totais, saldos e relatórios use `bigint`.
- Drizzle: `bigint("amount_cents", { mode: "number" })` enquanto couber em 2^53; `mode: "bigint"` se não couber.
- Nome da coluna com sufixo `_cents` evita ambiguidade. Moeda em coluna separada se um dia houver mais de BRL (este pacote só trata BRL).

## Nas bordas

| Sistema                                       | Formato                                 | Conversão com `Money`                                   |
| --------------------------------------------- | --------------------------------------- | ------------------------------------------------------- |
| Domínio, banco, filas                         | inteiro em centavos                     | `Money.fromCents(n)` / `m.toNumber()` / `m.toBigInt()`  |
| Stripe                                        | inteiro em minor units (`amount: 1490`) | igual ao domínio, sem conversão                         |
| Asaas                                         | decimal em reais (`value: 24.9`)        | `Money.fromGatewayNumber(24.9)` e `m.toGatewayNumber()` |
| APIs que devolvem string decimal (`"147.00"`) | string com ponto                        | `Money.fromDecimalString(s)` e `m.toDecimalString()`    |
| Tela pt-BR                                    | `R$ 1.234,56`                           | `m.format()` e `Money.parseBRL(texto)`                  |
| JSON entre serviços nossos                    | centavos (number)                       | `JSON.stringify(m)` já gera centavos                    |

`fromGatewayNumber` e `fromDecimalString` **rejeitam mais de 2 casas decimais** (lançam `RangeError`) em vez de arredondar em silêncio.
`fromGatewayNumber(1.005)` falha de propósito: um valor assim já veio errado do outro lado.

## Divisão e rateio sem perder centavo

`allocate(pesos)` reparte um total proporcionalmente e garante que **a soma das partes é igual ao total**.
Método do maior resto: cada parte recebe o piso da sua fração; os centavos que sobram vão um a um para quem tem o maior resto, e empate vai para o menor índice (resultado determinístico). Peso zero nunca recebe sobra.

```ts
Money.fromCents(1000).split(3).map(String); // ["R$ 3,34", "R$ 3,33", "R$ 3,33"]
Money.fromCents(1001).allocate([70, 30]); // 7,01 e 3,00
Money.fromCents(1).split(3); // 0,01 / 0,00 / 0,00 (não cria centavo)
```

Percentual: `applyBps(250)` aplica 2,5% (1 bps = 0,01%) com arredondamento meio para longe do zero. O resultado arredondado **não fecha** com o resto: para repartir uma comissão e o saldo, calcule a comissão com `applyBps` e use `subtract` para o resto, ou use `allocate([bps, 10000 - bps])`.

## O que o pacote não faz

- Outras moedas e câmbio.
- Regra de negócio (planos, descontos, pró-rata, repasse). Isso é do produto.
- Aceitar `number` fracionário em `fromCents`: lança.
