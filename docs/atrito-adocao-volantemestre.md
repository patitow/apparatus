# Atritos da primeira adoção real de `@patitow/payments`

Registro do que travou, incomodou ou precisou de contorno ao levar o processador de webhook
(`createWebhookProcessor`) e a suíte de conformidade para um projeto de adoção: um app Next.js 15
(App Router, runtime Node, ESM, `moduleResolution: bundler`, `allowImportingTsExtensions`), Postgres
com driver `pg` + Drizzle, testes `node:test` via `tsx` e limiar de cobertura em `src/lib/**`.
O projeto já tinha uma fila de webhook própria em produção (gravar antes de processar, reprocessamento
por cron, tabela com `status/attempts/next_attempt_at/locked_until`), que não podia regredir.

Cada item diz o que aconteceu, como foi contornado no projeto e o que voltar para o Apparatus.

## O que funcionou sem atrito

- `apparatus add payments --keep-ext` rodou de fora do monorepo, achou o registry empacotado e copiou
  os 12 arquivos. O código copiado passou de primeira no `tsc` estrito do projeto
  (`noUncheckedIndexedAccess`, `noUnusedLocals`, `noImplicitReturns`...) e no ESLint do Next, sem
  ajuste. Nada de ESM/CJS: o núcleo não importa `node:*` nem pacote nenhum.
- O contrato `WebhookEventStore` coube numa tabela existente com outro vocabulário de status, sem
  mudar o processador.
- A suíte de conformidade pegou um bug real na primeira rodada (item 1), o que é exatamente o papel dela.

## Atritos

### 1. Suíte de conformidade compara JSON pela ordem das chaves (bug)

`payload sobrevive à ida e volta` (e o `body` do replay de idempotência) comparam com
`JSON.stringify(a) === JSON.stringify(b)`. `jsonb` do Postgres não guarda a ordem das chaves, então
**qualquer store Postgres com `payload jsonb` (o próprio esboço do doc) falha** esse teste.

- Contorno: no `testing.ts` copiado, comparar com JSON canônico (chaves ordenadas).
- Voltar: trocar as duas comparações por `canonicalJson()` (ou deep-equal) no `testing.ts`.

### 2. Janela de concorrência no `claim` com ordem por chave

O SQL de exemplo faz o `NOT EXISTS` (há evento mais antigo da mesma chave pendente?) e o `UPDATE` no
mesmo statement, mas em `READ COMMITTED` o snapshot do subselect não vê o que outra transação está
gravando. Dois casos deixam dois eventos da mesma chave rodando juntos:

- um evento com `receivedAt` anterior é gravado (outra instância, relógio próprio) enquanto o mais novo
  é reservado: o mais novo não o vê, e depois o mais antigo não é bloqueado por ser "mais antigo";
- duas reservas simultâneas, cada uma sem ver a gravação ou a trava da outra.

Correção aplicada no projeto (vale como referência para o `@patitow/pg`):

1. Regra extra no `claim`: também bloqueia se houver outro evento pendente da mesma chave **com trava
   ativa** (`p.locked_until > $now`). Garante "um por vez por chave" mesmo com chegada fora de ordem.
2. `insertIfAbsent` e `claim` de evento com `orderKey` rodam numa transação com
   `pg_advisory_xact_lock(<namespace int>, hashtext(order_key))`. Gravação e reserva da mesma chave
   ficam serializadas, então o `NOT EXISTS` sempre vê o vizinho já confirmado. Evento sem chave não
   paga o custo (statement único, sem transação).
3. Índice parcial `(order_key, created_at) WHERE order_key IS NOT NULL AND status IN (pendentes)`.

- Voltar: atualizar o esboço do doc com (1) e (2) e acrescentar à suíte de conformidade um teste de
  "evento mais antigo chega depois de o mais novo estar reservado: não reserva até o mais novo
  concluir" (hoje a suíte não pega esse caso; o store do esboço passa e está errado). O caso das
  reservas simultâneas não é determinístico; o projeto testou que a reserva espera o advisory lock da
  chave segurado por outra conexão.

### 3. Não há falha permanente

Todo erro de handler é transitório (backoff até `maxAttempts`). O projeto tinha erro de "corpo
malformado" que ia direto para `dead`, sem 8 tentativas inúteis.

- Contorno: o handler marca o id num `Set` antes de relançar e um decorator do store troca
  `dead: false` por `dead: true` no `markFailed` daquele id (mesma gravação, com o token). Funciona,
  mas o `process()` devolve `retry_scheduled` para um evento que ficou `dead`.
- Voltar: exportar `PermanentWebhookError` (ou `context.giveUp()`), tratado no `fail()` como `dead`
  imediato, com o outcome `dead`.

### 4. Tentativa que derruba o processo não conta

`attempts` só sobe no `markFailed`. Se o handler derruba o processo (OOM, timeout de função, deploy no
meio), a trava vence, outro worker reserva e `attempts` continua igual: um evento venenoso que mata o
processo roda para sempre e nunca vira `dead`.

- Contorno: no store do projeto `attempts` conta tentativas **iniciadas** (o `claim` soma 1 e devolve
  `attempts - 1` para o núcleo); `claim`/`listDue` recusam quem esgotou e um método extra
  (`aposentarEsgotados`, chamado pelo cron antes do `processDue`) leva esses para `dead`.
- Voltar: decidir no contrato. Sugestão: `claim` incrementa `attempts` (tentativa iniciada) e o núcleo
  usa esse valor; `claim` não reserva quem já atingiu `maxAttempts` e o `processDue` aposenta esses.
  Muda a suíte (`attempts` depois do `claim`).

### 5. `listDue` lista eventos travados

O contrato pede "pendentes com `nextAttemptAt <= now`", sem excluir trava ativa. Eventos em
processamento ocupam o `limit` do lote e geram `claim` inútil (`skipped`).

- Contorno: o `listDue` do projeto também filtra `locked_until IS NULL OR locked_until <= now` (a suíte
  aceita).
- Voltar: pôr a condição no contrato, no store em memória e no esboço SQL.

### 6. Sem colunas extras no evento gravado

`NewWebhookEvent` só tem `id/provider/type/payload/orderKey/receivedAt`. A tabela do projeto tem
colunas de auditoria e consulta (id da cobrança, da assinatura, valor), usadas por outras rotinas
(régua de cobrança lê o último `PAYMENT_OVERDUE` por assinatura).

- Contorno: o store recebe uma função `colunas(payload)` e preenche as colunas na gravação.
- Voltar: documentar o padrão "extrator de colunas" no guia do store (ou um campo `meta` opcional).

### 7. Contrato exige colunas novas: `lock_token` (e `order_key`)

Sem `lock_token` não dá para cumprir "só o dono conclui" (a tabela do projeto tinha só
`locked_until`). Foi preciso uma migração aditiva (`lock_token text`, `order_key text`, índice
parcial). Não é defeito, mas o doc dá a impressão de que basta a tabela de exemplo.

- Voltar: no guia, uma seção "adaptar uma tabela existente" com o mínimo obrigatório (chave única do
  evento, status mapeável, attempts, next_attempt_at, locked_until, **lock_token**) e o mapeamento de
  status legados (ex.: `processing`/`failed` = `pending`).

### 8. Sem handler padrão

`handlers` é por tipo e tipo sem handler é concluído em silêncio. O projeto tinha um único aplicador
que decide pelo tipo; foi preciso listar os tipos com efeito. Esquecer um tipo novo na lista o descarta
sem erro.

- Voltar: aceitar `handlers["*"]` (ou `defaultHandler`) e registrar em `warn`, não `debug`, quando não
  houver handler.

### 9. `receive` recusa id vazio, tipo vazio e id com mais de 200 caracteres

O projeto aplicava sem deduplicar quando não havia id. `invalid_event` não diz qual regra falhou.

- Contorno: no projeto, sem id ou tipo (ou `invalid_event`), aplica direto como antes.
- Voltar: documentar o limite de 200 e devolver um `reason` (`missing_id`, `id_too_long`, `missing_type`).

### 10. O exemplo de Next.js processa depois da resposta

O exemplo usa `after()` e responde só `{ received, duplicate }`. O projeto respondia `retry: true`
quando o processamento falhava, e os testes dependem de o efeito estar aplicado quando a resposta sai.

- Contorno: `await processor.process(...)` dentro da requisição e mapeamento do outcome para a
  resposta antiga (`processed` → ok, `skipped` de duplicata → `duplicate`, resto → `retry`).
- Voltar: mostrar as duas variantes no doc (síncrona e com `after`) e o que cada outcome significa
  para a resposta HTTP.

### 11. `lastError` muda de formato

`safeErrorMessage` grava `Nome: mensagem` com e-mail e números longos mascarados e corta em 200. O
projeto gravava só a mensagem, até 300. Melhor para dado pessoal, mas muda o texto de quem consulta a
tabela. Só registro.

### 12. CLI sem granularidade e cópia com código morto

`add payments` copia os 12 arquivos (gateway, env, idempotência, estados, segurança...) quando o projeto
só queria o processador e a suíte. Os não usados ficaram de fora do relatório de cobertura (o
`node:test` só mede o que carrega), mas `memory.ts` entra pelo `testing.ts` com 17% de funções
cobertas e derruba a média.

- Contorno: apagar os arquivos não usados (ficaram `events`, `ports`, `result`, `webhook-processor`,
  `memory`, `testing`; o `index.ts` sai porque reexporta tudo).
- Voltar: `add payments/webhook` (subitens com dependências entre arquivos) ou `--only <arquivo>`
  resolvendo os imports relativos; e separar `memory.ts` do `testing.ts` (import próprio
  `payments/testing/memory`) para a suíte não arrastar as implementações em memória.

### 13. `payments-asaas` não serviu para esse webhook (avaliação)

Avaliado e não adotado nesta etapa:

- o parser devolve `null` (sem gravar) para tipos fora do mapa; o projeto grava todo evento para auditoria;
- o payload vira `PaymentEvent` normalizado; a fila do projeto guarda o corpo bruto e há eventos antigos
  pendentes nesse formato, que o reprocessamento precisa ler;
- o handler de negócio lê o corpo bruto no formato do Asaas; passar para o evento normalizado é
  reescrever o handler, fora do escopo de uma migração sem mudança de comportamento;
- token vazio: o projeto responde 503 (fail-closed com mensagem própria); o parser só devolve `false`
  (vira 401).

- Voltar: opção `keepRaw` (guardar o corpo bruto junto do evento normalizado) e `parse` que devolva
  `{ id, type, event: null }` para tipos ignorados, para quem quer gravar tudo.

### 14. Pequenos

- O processador é criado com `getPgPool()`, então precisa de criação preguiçosa (singleton) para não
  exigir `DATABASE_URL` no import do módulo (o build do Next importa as rotas). Vale uma nota no doc.
- O núcleo usa o relógio da aplicação e o projeto antes usava `now()` do banco. Com app e banco no
  mesmo host não muda nada; com relógios diferentes, trava e espera passam a seguir a aplicação.
- O aviso da CLI fala em `import "server-only"`, mas o projeto não tem o pacote `server-only` instalado;
  vale dizer no aviso que é opcional e o que fazer sem ele.
