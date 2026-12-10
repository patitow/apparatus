# Estrutura do Apparatus

O **Apparatus** é um monorepo: um único repositório (`patitow/apparatus`) com vários pacotes pequenos dentro de `packages/`. Cada pacote faz uma coisa e pode ser usado de dois jeitos.

## Os dois jeitos de usar

| Modo                | Como                                  | Quando usar                                                                                                                         |
| ------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Instalar do npm** | `pnpm add @patitow/br`                | Código puro e estável, que você não quer editar por projeto (CPF, dinheiro, datas).                                                 |
| **Copiar o código** | `npx @patitow/apparatus add payments` | Código que você quer adaptar por projeto (pagamentos, auth). O código passa a ser do seu repositório, sem dependência do Apparatus. |

O segundo modo é o "estilo shadcn": a CLI copia os arquivos-fonte para `src/lib/<item>/`, troca os imports `@patitow/...` por caminhos relativos e acrescenta o cabeçalho "agora o código é seu". O catálogo do que dá para copiar é o `registry.json` da raiz.

## Os pacotes

| Pacote                    | Roda onde                     | O que é                                                                                                                                                                                                                                |
| ------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@patitow/br`             | Node, navegador, React Native | CPF/CNPJ, telefone E.164, dinheiro em centavos (`Money`), data civil de Recife, `redact()` para logs. Zero dependências.                                                                                                               |
| `@patitow/payments`       | **Só servidor**               | Núcleo de pagamentos: porta do gateway, eventos normalizados, máquina de estados da cobrança, processador de webhook (persistir primeiro), idempotência, validação de ambiente de produção, suítes de conformidade. Zero dependências. |
| `@patitow/payments-asaas` | **Só servidor**               | Adaptador do Asaas v3 para a porta do `payments`.                                                                                                                                                                                      |
| `@patitow/apparatus`      | Terminal                      | A CLI `apparatus add/list`.                                                                                                                                                                                                            |
| `@patitow/tsconfig`       | Build                         | `tsconfig` base estrito.                                                                                                                                                                                                               |

## Como as peças se encaixam (portas e adaptadores)

```
seu app (Fastify, Next...)
   │  chama
   ▼
@patitow/payments  ── define PORTAS (interfaces):  WebhookEventStore, IdempotencyStore,
   │                                              JobLock, Clock, Logger, PaymentGateway
   │  é implementado por
   ├── @patitow/payments-asaas   (adaptador do gateway: fala com a API do Asaas)
   └── um store no SEU banco     (Postgres, por exemplo; hoje só o contrato e a suíte de teste existem)
```

- O **núcleo** decide as regras (qual transição de estado vale, quando reprocessar, quando desistir) e não sabe nada de banco, HTTP ou framework.
- Um **adaptador** traduz o mundo de fora para o núcleo (o Asaas manda `PAYMENT_CONFIRMED`; o núcleo entende `PAID`).
- Um **store** guarda os dados. Quem escreve um store novo roda a **suíte de conformidade** (`@patitow/payments/testing`) para provar que ele não duplica evento nem perde reserva.

## Regra de cliente e servidor

- Pacotes de **servidor** (`payments`, `payments-asaas`) nunca entram em bundle de app ou de navegador. O `package.json` deles só tem a condição `node` em `exports`, e há um teste que falha se um pacote de cliente importar um pacote de servidor.
- Pacotes **puros** (`br`) servem aos dois lados.
- Ofuscar JavaScript no cliente não protege nada: o que é sensível deve rodar só no servidor.

## Regra do dinheiro

Dinheiro é sempre **inteiro em centavos** no domínio e no banco. A conversão para decimal em reais acontece só na borda do gateway (o Asaas usa reais). Ver [dinheiro.md](dinheiro.md).

## Regra de extração

Só vira pacote o que já apareceu em pelo menos dois projetos reais e que tenha um uso verdadeiro. Cada extração de peça sensível (pagamento, criptografia) vem com uma suíte de conformidade.

## Mapa do repositório

```
apparatus/
  packages/br, payments, payments-asaas, apparatus, tsconfig
  registry.json      catálogo do que a CLI copia
  docs/              estrutura.md (este), decisoes.md, dinheiro.md, pagamentos.md, roadmap.md
  scripts/           empacotamento do registry e ajuste dos .d.ts
  .changeset/        controle de versões
  .github/workflows/ CI
```
