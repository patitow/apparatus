---
"@patitow/payments": minor
"@patitow/payments-asaas": minor
"@patitow/apparatus": minor
"@patitow/br": patch
---

Pagamentos (somente servidor): `@patitow/payments` com porta do gateway, eventos normalizados, máquina de estados `nextPaymentState`, processador de webhook persistir-primeiro (backoff, `dead`, reprocessamento, proteção contra duplicata concorrente), idempotência com reserva, validação de ambiente e kit de conformidade das portas em `@patitow/payments/testing`; `@patitow/payments-asaas` com o adaptador Asaas v3. A CLI ganha `apparatus add payments` e `apparatus add payments-asaas` (reescreve imports entre itens copiados). `@patitow/br` ganha a condição `@patitow/source` para testes do monorepo.
