# Roadmap

Legenda: [x] feito, [ ] pendente. A ordem dentro de cada bloco é a ordem sugerida.

## Feito

- [x] F0 Fundação do monorepo (pnpm, Biome, changesets, CI, registry e CLI de cópia).
- [x] F1 `@patitow/br` (CPF, CNPJ alfanumérico, telefone, dinheiro em centavos, data de Recife, `redact()`).
- [x] F4a `@patitow/payments` e `@patitow/payments-asaas` (núcleo, adaptador e suítes de conformidade). Ver [pagamentos.md](pagamentos.md).

## Falta fechar o que já existe

- [ ] **Usar o `payments` em um projeto real** antes de escrever mais pacotes. Escolher um projeto do próprio mantenedor, sem dono externo. Os bugs de integração só aparecem em uso.
- [ ] **Store Postgres do `payments`** testado com a suíte de conformidade. Hoje só há o contrato e um SQL de exemplo na documentação, que tem uma janela de concorrência na ordem por cobrança (resolver com advisory lock por cobrança ou um worker por vez).
- [ ] **Job de reconciliação pronto:** hoje existe só a função pura `eventToConverge`.
- [ ] **Revisar a condição `@patitow/source`** nos `exports` (existe só para os testes rodarem sem build) e simplificar a CLI de cópia, que é a parte mais frágil.
- [ ] **Eventos normalizados genéricos:** parte do vocabulário nasceu do Asaas. Validar com um segundo provedor antes de congelar a API.
- [ ] Confirmar que o escopo `@patitow` existe no npm e publicar a primeira versão (exige login e 2FA do dono; release com provenance pelo GitHub Actions depois).

## Próximos pacotes (cada um só se já aparece em 2+ projetos)

| Item                                    | Por quê                                                                                           | Observação                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Erros tipados / `Result`**            | O `br` lança ou devolve booleano e o `payments` usa `Result`.                                     | Um tipo de erro único, com código estável e sem dado pessoal na mensagem.                                     |
| **`env`** (config com schema)           | Os projetos validam produção na mão (chave de produção, URL, tamanho mínimo de segredo).          | Produção não pode apontar para sandbox. Hoje `validateGatewayEnv` cobre só o gateway.                         |
| **Lock, rate limit e jobs em Postgres** | Aparece em 2 a 4 projetos.                                                                        | Mesma porta `JobLock`; um helper `withJobLock` com advisory lock de sessão é a base.                          |
| **Store de idempotência em Postgres**   | Mais de um projeto reimplementa.                                                                  | Reserva atômica antes de executar, com lease.                                                                 |
| **`node-crypto`**                       | Cifra de campo versionada e HMAC de token repetidos.                                              | Formato `v<id>:iv:tag:data`, chaveiro com rotação, script de rotação em lotes (já existe em um dos projetos). |
| **Auth** (better-auth, OTP, passkey)    | É a maior duplicação depois de pagamentos.                                                        | Fazer por último dos itens de servidor: é grande e atrelado a framework.                                      |
| **Outbox**                              | Gravar o efeito e o evento na mesma transação e entregar depois (e-mail, push, webhook de saída). | É o espelho do "persistir primeiro" do webhook de entrada.                                                    |
| **Observabilidade sem dado pessoal**    | Logger com `redact`, id de correlação e formato único.                                            | Atenção ao custo: `redact()` roda várias regex; usar em erros, não em toda linha.                             |
| **Feature flags simples**               | Ligar nota fiscal ou um adaptador sem deploy.                                                     | Arquivo ou tabela, nada de serviço externo.                                                                   |
| **Contratos de API (schemas zod)**      | Servidor e apps (React Native e web) importam o mesmo schema.                                     | Pode ir para os dois lados: não tem segredo.                                                                  |
| **Harness de integração com Postgres**  | Cada projeto reescreve (container, migração, limpeza).                                            | Pacote `testing` reutilizável.                                                                                |

## Fora do escopo

- Código de empregadores e de clientes, ou qualquer coisa sob segredo comercial.
- Segredos, chaves e dados pessoais, em qualquer arquivo ou teste.
- UI. Se um dia houver, vai como registry no estilo shadcn, não como pacote.
