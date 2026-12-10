import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import {
  isValidIdempotencyKey,
  runIdempotent,
  scopeIdempotencyKey,
  sha256Hex,
} from "@patitow/payments";
import {
  InMemoryIdempotencyStore,
  InMemoryJobLock,
  InMemoryWebhookEventStore,
  ManualClock,
  runIdempotencyStoreConformance,
  runJobLockConformance,
  runWebhookEventStoreConformance,
} from "@patitow/payments/testing";

// As implementações em memória passam no mesmo kit que um store Postgres precisa passar.
runWebhookEventStoreConformance({ test, createStore: () => new InMemoryWebhookEventStore() });
runIdempotencyStoreConformance({ test, createStore: () => new InMemoryIdempotencyStore() });
runJobLockConformance({ test, createStore: () => new InMemoryJobLock() });

describe("kit de conformidade detecta store quebrado", () => {
  it("store que deixa duplicar falha a suíte", async () => {
    class Leaky extends InMemoryWebhookEventStore {
      override async insertIfAbsent(e: Parameters<InMemoryWebhookEventStore["insertIfAbsent"]>[0]) {
        const r = await super.insertIfAbsent(e);
        return { ...r, inserted: true };
      }
    }
    const failures: string[] = [];
    const pending: Promise<void>[] = [];
    runWebhookEventStoreConformance({
      createStore: () => new Leaky(),
      test: (name, fn) => {
        pending.push(fn().catch(() => void failures.push(name)));
      },
    });
    await Promise.all(pending);
    assert.ok(failures.some((n) => n.includes("id repetido")));
    assert.ok(failures.some((n) => n.includes("concorrente grava uma vez")));
  });
});

describe("runIdempotent", () => {
  it("executa uma vez e repete a resposta", async () => {
    const store = new InMemoryIdempotencyStore();
    let runs = 0;
    const run = async () => {
      runs++;
      return { status: 201, body: { id: "x" } };
    };
    const a = await runIdempotent({ store, key: "k1", fingerprint: "f", run });
    const b = await runIdempotent({ store, key: "k1", fingerprint: "f", run });
    assert.equal(a.kind, "executed");
    assert.deepEqual(b, { kind: "replay", response: { status: 201, body: { id: "x" } } });
    assert.equal(runs, 1);
    assert.equal(
      (await runIdempotent({ store, key: "k1", fingerprint: "g", run })).kind,
      "mismatch",
    );
  });

  it("simultâneas: só uma executa, a outra recebe busy", async () => {
    const store = new InMemoryIdempotencyStore();
    let runs = 0;
    const run = async () => {
      runs++;
      await new Promise((r) => setTimeout(r, 5));
      return { status: 200, body: null };
    };
    const results = await Promise.all([
      runIdempotent({ store, key: "k", fingerprint: "f", run }),
      runIdempotent({ store, key: "k", fingerprint: "f", run }),
    ]);
    assert.equal(runs, 1);
    assert.deepEqual(results.map((r) => r.kind).sort(), ["busy", "executed"]);
  });

  it("5xx e exceção soltam a reserva", async () => {
    const store = new InMemoryIdempotencyStore();
    const clock = new ManualClock();
    const r5 = await runIdempotent({
      store,
      clock,
      key: "k",
      fingerprint: "f",
      run: async () => ({ status: 503, body: null }),
    });
    assert.equal(r5.kind, "executed");
    await assert.rejects(
      runIdempotent({
        store,
        key: "k",
        fingerprint: "f",
        run: async () => {
          throw new Error("x");
        },
      }),
    );
    const ok = await runIdempotent({
      store,
      key: "k",
      fingerprint: "f",
      run: async () => ({ status: 200, body: 1 }),
    });
    assert.equal(ok.kind, "executed");
  });

  it("chave com escopo e validação do cabeçalho", async () => {
    assert.equal(
      await sha256Hex("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    const a = await scopeIdempotencyKey({ principal: "u1", method: "post", path: "/c", key: "k" });
    const b = await scopeIdempotencyKey({ principal: "u2", method: "POST", path: "/c", key: "k" });
    assert.notEqual(a, b);
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.equal(isValidIdempotencyKey("abc-123"), true);
    assert.equal(isValidIdempotencyKey(""), false);
    assert.equal(isValidIdempotencyKey("a b"), false);
    assert.equal(isValidIdempotencyKey("x".repeat(256)), false);
  });
});
