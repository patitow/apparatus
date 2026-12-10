/**
 * Kit de testes de conformidade das portas. Rode a mesma suíte contra a sua implementação
 * (Postgres, Redis, outro) para provar que ela cumpre o contrato que o processador espera.
 *
 * Independe de runner: passe a função de teste do seu framework (`it`/`test` do `node:test`,
 * vitest ou jest).
 *
 * ```ts
 * import { test } from "node:test";
 * import { runWebhookEventStoreConformance } from "@patitow/payments/testing";
 * runWebhookEventStoreConformance({ test, createStore: async () => makePgStore(await freshDb()) });
 * ```
 */
import type {
  IdempotencyStore,
  JobLock,
  NewWebhookEvent,
  StoredWebhookEvent,
  WebhookEventStore,
} from "./ports.ts";

export {
  InMemoryIdempotencyStore,
  InMemoryJobLock,
  InMemoryWebhookEventStore,
  type LogEntry,
  ManualClock,
  MemoryLogger,
} from "./memory.ts";

/** Assinatura mínima comum a `node:test`, vitest e jest. */
export type TestFn = (name: string, fn: () => Promise<void>) => unknown;

export class ConformanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConformanceError";
  }
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ConformanceError(message);
}

function same(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new ConformanceError(
      `${message}: esperado ${JSON.stringify(expected)}, veio ${JSON.stringify(actual)}`,
    );
  }
}

function sameTime(actual: Date | null | undefined, expected: Date, message: string): void {
  check(actual instanceof Date, `${message}: esperado Date`);
  same(actual.getTime(), expected.getTime(), message);
}

const T0 = new Date("2026-03-01T10:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

let seq = 0;
function uid(prefix: string): string {
  seq++;
  return `${prefix}_${Date.now().toString(36)}_${seq}_${Math.random().toString(36).slice(2, 8)}`;
}

function newEvent(overrides: Partial<NewWebhookEvent> = {}): NewWebhookEvent {
  return {
    id: uid("evt"),
    provider: "fake",
    type: "PAID",
    payload: { chargeId: "chg_1", amountCents: 1490, nested: { ok: true, list: [1, 2] } },
    orderKey: null,
    receivedAt: T0,
    ...overrides,
  };
}

type Factory<S> = {
  test: TestFn;
  /** Devolve um store limpo (ou isolado) para cada teste. */
  createStore: () => S | Promise<S>;
  /** Chamado ao fim de cada teste (fechar conexão, apagar banco). */
  cleanup?: (store: S) => void | Promise<void>;
  /** Prefixo dos nomes de teste. */
  prefix?: string;
};

function makeRunner<S>(f: Factory<S>, label: string) {
  const prefix = f.prefix ?? label;
  return (name: string, body: (store: S) => Promise<void>) =>
    f.test(`${prefix}: ${name}`, async () => {
      const store = await f.createStore();
      try {
        await body(store);
      } finally {
        await f.cleanup?.(store);
      }
    });
}

async function claimOf(
  store: WebhookEventStore,
  id: string,
  now: Date,
  token = uid("tok"),
  ignoreBackoff = false,
): Promise<StoredWebhookEvent | null> {
  return store.claim(id, {
    now,
    lockUntil: new Date(now.getTime() + 60_000),
    lockToken: token,
    ignoreBackoff,
  });
}

/** Suíte de conformidade de `WebhookEventStore`. */
export function runWebhookEventStoreConformance(f: Factory<WebhookEventStore>): void {
  const run = makeRunner(f, "WebhookEventStore");

  run("insertIfAbsent grava evento novo como pending", async (store) => {
    const e = newEvent({ orderKey: "charge:1" });
    const r = await store.insertIfAbsent(e);
    same(r.inserted, true, "inserted");
    same(r.event.id, e.id, "id");
    same(r.event.status, "pending", "status");
    same(r.event.attempts, 0, "attempts");
    same(r.event.orderKey, "charge:1", "orderKey");
    same(r.event.lockedUntil, null, "lockedUntil");
    same(r.event.lastError, null, "lastError");
    sameTime(r.event.receivedAt, T0, "receivedAt");
    sameTime(r.event.nextAttemptAt, T0, "nextAttemptAt começa no recebimento");
  });

  run("payload sobrevive à ida e volta (JSON)", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    const got = await store.get(e.id);
    check(got, "get devolveu null");
    same(JSON.stringify(got.payload), JSON.stringify(e.payload), "payload");
    same(await store.get(uid("missing")), null, "get de id inexistente");
  });

  run("insertIfAbsent com id repetido não sobrescreve", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    const again = await store.insertIfAbsent({ ...e, type: "OVERDUE", payload: { other: 1 } });
    same(again.inserted, false, "inserted na duplicata");
    same(again.event.type, "PAID", "tipo original mantido");
  });

  run("insertIfAbsent concorrente grava uma vez só", async (store) => {
    const e = newEvent();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => store.insertIfAbsent({ ...e })),
    );
    same(results.filter((r) => r.inserted).length, 1, "quantos inseriram");
  });

  run("claim trava; outro claim com a trava ativa recebe null", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    const first = await claimOf(store, e.id, at(1000), "tok_a");
    check(first, "primeiro claim deveria reservar");
    same(first.lockToken, "tok_a", "lockToken");
    sameTime(first.lockedUntil, at(61_000), "lockedUntil");
    same(await claimOf(store, e.id, at(2000)), null, "segundo claim");
  });

  run("claim concorrente: exatamente um vence", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => claimOf(store, e.id, at(1000), `tok_${i}`)),
    );
    same(results.filter(Boolean).length, 1, "quantos reservaram");
  });

  run("claim assume trava vencida", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    check(await claimOf(store, e.id, at(0), "tok_a"), "claim inicial");
    const taken = await claimOf(store, e.id, at(60_000), "tok_b");
    check(taken, "trava vencida (lockedUntil <= now) deveria ser assumida");
    same(taken.lockToken, "tok_b", "novo dono");
    same(await store.markProcessed(e.id, "tok_a", at(60_001)), false, "dono antigo não conclui");
  });

  run("claim respeita o backoff, salvo ignoreBackoff", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    const c = await claimOf(store, e.id, at(0), "tok_a");
    check(c, "claim inicial");
    await store.markFailed(e.id, {
      lockToken: "tok_a",
      attempts: 1,
      lastError: "Error: x",
      nextAttemptAt: at(60_000),
      dead: false,
    });
    same(await claimOf(store, e.id, at(30_000)), null, "antes do backoff");
    check(await claimOf(store, e.id, at(30_000), "tok_f", true), "ignoreBackoff reserva");
  });

  run("claim respeita a ordem por orderKey", async (store) => {
    const older = newEvent({ orderKey: "charge:9", receivedAt: at(0) });
    const newer = newEvent({ orderKey: "charge:9", receivedAt: at(10) });
    const other = newEvent({ orderKey: "charge:8", receivedAt: at(20) });
    const free = newEvent({ orderKey: null, receivedAt: at(30) });
    await store.insertIfAbsent(newer);
    await store.insertIfAbsent(older);
    await store.insertIfAbsent(other);
    await store.insertIfAbsent(free);
    same(await claimOf(store, newer.id, at(100)), null, "mais novo bloqueado pelo mais antigo");
    check(await claimOf(store, other.id, at(100)), "outra chave não bloqueia");
    check(await claimOf(store, free.id, at(100)), "orderKey nulo não bloqueia");
    const o = await claimOf(store, older.id, at(100), "tok_o");
    check(o, "mais antigo reserva");
    same(await store.markProcessed(older.id, "tok_o", at(101)), true, "conclui o mais antigo");
    check(await claimOf(store, newer.id, at(102)), "mais novo liberado depois do antigo");
  });

  run("markProcessed exige o token do dono", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    check(await claimOf(store, e.id, at(0), "tok_a"), "claim");
    same(await store.markProcessed(e.id, "tok_x", at(1)), false, "token errado");
    same(await store.markProcessed(e.id, "tok_a", at(5)), true, "token certo");
    const got = await store.get(e.id);
    check(got, "get");
    same(got.status, "processed", "status");
    sameTime(got.processedAt, at(5), "processedAt");
    same(got.lockedUntil, null, "trava solta");
    same(got.lockToken, null, "token solto");
    same(await claimOf(store, e.id, at(10)), null, "processado não é reservado");
    same(await store.markProcessed(e.id, "tok_a", at(6)), false, "concluir de novo");
  });

  run("markFailed registra tentativa e dead encerra", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    check(await claimOf(store, e.id, at(0), "tok_a"), "claim");
    same(
      await store.markFailed(e.id, {
        lockToken: "tok_x",
        attempts: 1,
        lastError: "x",
        nextAttemptAt: at(1),
        dead: false,
      }),
      false,
      "token errado",
    );
    same(
      await store.markFailed(e.id, {
        lockToken: "tok_a",
        attempts: 3,
        lastError: "Error: falhou",
        nextAttemptAt: at(240_000),
        dead: false,
      }),
      true,
      "token certo",
    );
    let got = await store.get(e.id);
    check(got, "get");
    same(got.status, "pending", "status");
    same(got.attempts, 3, "attempts");
    same(got.lastError, "Error: falhou", "lastError");
    sameTime(got.nextAttemptAt, at(240_000), "nextAttemptAt");
    same(got.lockedUntil, null, "trava solta");

    check(await claimOf(store, e.id, at(240_000), "tok_b"), "claim depois do backoff");
    await store.markFailed(e.id, {
      lockToken: "tok_b",
      attempts: 4,
      lastError: "Error: de novo",
      nextAttemptAt: at(500_000),
      dead: true,
    });
    got = await store.get(e.id);
    same(got?.status, "dead", "status dead");
    same(await claimOf(store, e.id, at(900_000), "tok_c", true), null, "dead não é reservado");
  });

  run("listDue traz só pendentes vencidos, em ordem e com limite", async (store) => {
    const a = newEvent({ receivedAt: at(0) });
    const b = newEvent({ receivedAt: at(10) });
    const c = newEvent({ receivedAt: at(20) });
    const done = newEvent({ receivedAt: at(5) });
    for (const e of [c, a, done, b]) await store.insertIfAbsent(e);
    check(await claimOf(store, done.id, at(30), "tok_d"), "claim done");
    await store.markProcessed(done.id, "tok_d", at(31));
    check(await claimOf(store, b.id, at(30), "tok_b"), "claim b");
    await store.markFailed(b.id, {
      lockToken: "tok_b",
      attempts: 1,
      lastError: "x",
      nextAttemptAt: at(10_000),
      dead: false,
    });
    const due = await store.listDue(at(100), 10);
    same(JSON.stringify(due), JSON.stringify([a.id, c.id]), "vencidos em ordem");
    same((await store.listDue(at(100), 1)).length, 1, "limite");
    const later = await store.listDue(at(10_000), 10);
    same(JSON.stringify(later), JSON.stringify([a.id, b.id, c.id]), "b entra quando vence");
  });

  run("reset volta dead (e processed, se pedido) para pending", async (store) => {
    const e = newEvent();
    await store.insertIfAbsent(e);
    same(await store.reset(e.id, at(1), false), false, "pending não reseta");
    check(await claimOf(store, e.id, at(0), "tok_a"), "claim");
    await store.markFailed(e.id, {
      lockToken: "tok_a",
      attempts: 10,
      lastError: "x",
      nextAttemptAt: at(999_999),
      dead: true,
    });
    same(await store.reset(e.id, at(50), false), true, "dead reseta");
    const got = await store.get(e.id);
    same(got?.status, "pending", "status");
    same(got?.attempts, 0, "attempts zerado");
    sameTime(got?.nextAttemptAt, at(50), "nextAttemptAt = now");
    check(await claimOf(store, e.id, at(50), "tok_b"), "claim depois do reset");
    await store.markProcessed(e.id, "tok_b", at(51));
    same(await store.reset(e.id, at(60), false), false, "processed sem includeProcessed");
    same(await store.reset(e.id, at(60), true), true, "processed com includeProcessed");
    same(await store.reset(uid("missing"), at(60), true), false, "inexistente");
  });

  run("purgeProcessed apaga só processados antigos", async (store) => {
    const old = newEvent();
    const recent = newEvent();
    const pending = newEvent();
    for (const e of [old, recent, pending]) await store.insertIfAbsent(e);
    check(await claimOf(store, old.id, at(0), "t1"), "claim old");
    await store.markProcessed(old.id, "t1", at(1000));
    check(await claimOf(store, recent.id, at(0), "t2"), "claim recent");
    await store.markProcessed(recent.id, "t2", at(5000));
    same(await store.purgeProcessed(at(2000)), 1, "quantos apagou");
    same(await store.get(old.id), null, "antigo apagado");
    check(await store.get(recent.id), "recente mantido");
    check(await store.get(pending.id), "pendente mantido");
  });
}

/** Suíte de conformidade de `IdempotencyStore`. */
export function runIdempotencyStoreConformance(f: Factory<IdempotencyStore>): void {
  const run = makeRunner(f, "IdempotencyStore");
  const opts = (token: string, now: Date, fingerprint = "fp1", leaseMs = 60_000) => ({
    now,
    token,
    fingerprint,
    leaseUntil: new Date(now.getTime() + leaseMs),
  });

  run("reserva chave nova", async (store) => {
    const r = await store.reserve(uid("k"), opts("t1", at(0)));
    same(r.kind, "reserved", "kind");
    if (r.kind === "reserved") same(r.token, "t1", "token");
  });

  run("em andamento: busy com mesmo corpo, mismatch com outro", async (store) => {
    const key = uid("k");
    await store.reserve(key, opts("t1", at(0)));
    same((await store.reserve(key, opts("t2", at(10)))).kind, "busy", "mesmo fingerprint");
    same(
      (await store.reserve(key, opts("t3", at(10), "fp2"))).kind,
      "mismatch",
      "outro fingerprint",
    );
  });

  run("reserva concorrente: exatamente uma vence", async (store) => {
    const key = uid("k");
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => store.reserve(key, opts(`t${i}`, at(0)))),
    );
    same(results.filter((r) => r.kind === "reserved").length, 1, "quantas reservaram");
  });

  run("complete guarda a resposta e o replay devolve igual", async (store) => {
    const key = uid("k");
    await store.reserve(key, opts("t1", at(0)));
    const response = { status: 201, body: { id: "abc", amountCents: 1490 } };
    same(await store.complete(key, "tx", response, at(100_000)), false, "token errado");
    same(await store.complete(key, "t1", response, at(100_000)), true, "token certo");
    const r = await store.reserve(key, opts("t2", at(10)));
    same(r.kind, "replay", "kind");
    if (r.kind === "replay") {
      same(r.response.status, 201, "status");
      same(JSON.stringify(r.response.body), JSON.stringify(response.body), "body");
    }
    same((await store.reserve(key, opts("t3", at(10), "fp2"))).kind, "mismatch", "outro corpo");
  });

  run("release solta a reserva", async (store) => {
    const key = uid("k");
    await store.reserve(key, opts("t1", at(0)));
    await store.release(key, "tx");
    same(
      (await store.reserve(key, opts("t2", at(1)))).kind,
      "busy",
      "release com token errado não solta",
    );
    await store.release(key, "t1");
    same((await store.reserve(key, opts("t3", at(2)))).kind, "reserved", "depois do release");
  });

  run("reserva vencida é assumida; o dono antigo não conclui", async (store) => {
    const key = uid("k");
    await store.reserve(key, opts("t1", at(0), "fp1", 1000));
    same((await store.reserve(key, opts("t2", at(1000)))).kind, "reserved", "lease vencido");
    same(
      await store.complete(key, "t1", { status: 200, body: null }, at(99_999)),
      false,
      "dono antigo",
    );
    same(
      await store.complete(key, "t2", { status: 200, body: null }, at(99_999)),
      true,
      "novo dono",
    );
  });

  run("resposta expirada libera a chave", async (store) => {
    const key = uid("k");
    await store.reserve(key, opts("t1", at(0)));
    await store.complete(key, "t1", { status: 200, body: "ok" }, at(5000));
    same((await store.reserve(key, opts("t2", at(4999)))).kind, "replay", "antes de expirar");
    same((await store.reserve(key, opts("t3", at(5000)))).kind, "reserved", "depois de expirar");
  });
}

/** Suíte de conformidade de `JobLock`. */
export function runJobLockConformance(f: Factory<JobLock>): void {
  const run = makeRunner(f, "JobLock");

  run("roda e devolve o valor", async (lock) => {
    const r = await lock.tryRun(uid("job"), async () => 42);
    same(r.ran, true, "ran");
    if (r.ran) same(r.value, 42, "value");
  });

  run("mesmo nome enquanto roda: não roda de novo", async (lock) => {
    const name = uid("job");
    let inner: { ran: boolean } | undefined;
    await lock.tryRun(name, async () => {
      inner = await lock.tryRun(name, async () => 1);
    });
    same(inner?.ran, false, "chamada aninhada");
  });

  run("nomes diferentes não se bloqueiam", async (lock) => {
    const a = uid("job");
    const b = uid("job");
    let inner: { ran: boolean } | undefined;
    await lock.tryRun(a, async () => {
      inner = await lock.tryRun(b, async () => 1);
    });
    same(inner?.ran, true, "outro nome");
  });

  run("solta a trava quando a função lança", async (lock) => {
    const name = uid("job");
    let thrown = false;
    try {
      await lock.tryRun(name, async () => {
        throw new Error("falha");
      });
    } catch {
      thrown = true;
    }
    same(thrown, true, "erro propagado");
    same((await lock.tryRun(name, async () => 1)).ran, true, "trava solta");
  });
}
