import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createWebhookProcessor,
  type PaymentEvent,
  paymentEventOrderKey,
  safeErrorMessage,
  type WebhookEventStore,
  webhookBackoffMs,
} from "@patitow/payments";
import {
  InMemoryJobLock,
  InMemoryWebhookEventStore,
  ManualClock,
  MemoryLogger,
} from "@patitow/payments/testing";

function paid(chargeId = "chg_1"): PaymentEvent {
  return {
    kind: "PAID",
    eventId: "evt_1",
    provider: "fake",
    chargeId,
    subscriptionId: null,
    amountCents: 1490,
    refundedCents: null,
    dueDate: "2026-01-10",
    checkoutUrl: null,
    externalReference: "order-1",
  };
}

function setup(handler: (e: PaymentEvent) => Promise<void>, extra: { maxAttempts?: number } = {}) {
  const store = new InMemoryWebhookEventStore();
  const clock = new ManualClock();
  const logger = new MemoryLogger();
  const calls: PaymentEvent[] = [];
  let tokens = 0;
  const processor = createWebhookProcessor<PaymentEvent>({
    store,
    clock,
    logger,
    newToken: () => `tok_${++tokens}`,
    handlers: {
      PAID: async (e) => {
        calls.push(e);
        await handler(e);
      },
    },
    ...extra,
  });
  return { store, clock, logger, calls, processor };
}

const input = (id: string, event: PaymentEvent = paid()) => ({
  id,
  provider: "fake",
  type: event.kind,
  payload: event,
  orderKey: paymentEventOrderKey(event),
});

describe("webhookBackoffMs", () => {
  it("dobra a cada tentativa e respeita o teto", () => {
    assert.equal(webhookBackoffMs(1), 60_000);
    assert.equal(webhookBackoffMs(2), 120_000);
    assert.equal(webhookBackoffMs(3), 240_000);
    assert.equal(webhookBackoffMs(50), 3_600_000);
    assert.equal(webhookBackoffMs(0), 60_000);
    assert.equal(webhookBackoffMs(4, 1000, 5000), 5000);
  });
});

describe("safeErrorMessage", () => {
  it("remove e-mail e sequências de dígitos e corta o tamanho", () => {
    const msg = safeErrorMessage(new Error("falhou para alguem@exemplo.test doc 123.456.789-00"));
    assert.equal(msg, "Error: falhou para [email] doc [num]");
    assert.equal(safeErrorMessage("x".repeat(500)).length, 200);
  });
});

describe("createWebhookProcessor", () => {
  it("grava primeiro, depois processa uma vez", async () => {
    const { processor, store, calls } = setup(async () => {});
    const r = await processor.receive(input("evt_1"));
    assert.ok(r.ok);
    assert.deepEqual(r.value, {
      id: "evt_1",
      duplicate: false,
      status: "pending",
      shouldProcess: true,
    });
    assert.equal(calls.length, 0, "receive não processa");
    assert.equal(await processor.process("evt_1"), "processed");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.amountCents, 1490);
    assert.equal((await store.get("evt_1"))?.status, "processed");
  });

  it("duplicata depois de processado não reprocessa", async () => {
    const { processor, calls } = setup(async () => {});
    await processor.receive(input("evt_1"));
    await processor.process("evt_1");
    const again = await processor.receive(input("evt_1"));
    assert.ok(again.ok);
    assert.equal(again.value.duplicate, true);
    assert.equal(again.value.shouldProcess, false);
    assert.equal(await processor.process("evt_1"), "skipped");
    assert.equal(calls.length, 1);
  });

  it("entregas concorrentes do mesmo evento: uma grava, o handler roda uma vez", async () => {
    const { processor, calls } = setup(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    const receipts = await Promise.all(
      Array.from({ length: 8 }, () => processor.receive(input("evt_c"))),
    );
    assert.equal(receipts.filter((r) => r.ok && !r.value.duplicate).length, 1);
    const outcomes = await Promise.all(Array.from({ length: 8 }, () => processor.process("evt_c")));
    assert.equal(outcomes.filter((o) => o === "processed").length, 1);
    assert.equal(outcomes.filter((o) => o === "skipped").length, 7);
    assert.equal(calls.length, 1);
  });

  it("falha agenda nova tentativa com backoff e erro sem dado pessoal", async () => {
    let fail = true;
    const { processor, store, clock, logger } = setup(async () => {
      if (fail) throw new Error("banco fora para cliente@exemplo.test");
    });
    await processor.receive(input("evt_f"));
    assert.equal(await processor.process("evt_f"), "retry_scheduled");
    const row = await store.get("evt_f");
    assert.equal(row?.attempts, 1);
    assert.equal(row?.lastError, "Error: banco fora para [email]");
    assert.equal(row?.nextAttemptAt.getTime(), clock.now().getTime() + 60_000);
    assert.ok(!JSON.stringify(logger.entries).includes("exemplo.test"));

    assert.equal(await processor.process("evt_f"), "skipped", "backoff ainda não venceu");
    assert.deepEqual((await processor.processDue()).processed, 0);
    clock.advance(60_000);
    fail = false;
    const summary = await processor.processDue();
    assert.deepEqual(summary, { ran: true, processed: 1, retried: 0, dead: 0, skipped: 0 });
  });

  it("reentrega do provedor (force) ignora o backoff", async () => {
    let fail = true;
    const { processor } = setup(async () => {
      if (fail) throw new Error("x");
    });
    await processor.receive(input("evt_r"));
    await processor.process("evt_r");
    fail = false;
    const again = await processor.receive(input("evt_r"));
    assert.ok(again.ok && again.value.duplicate && again.value.shouldProcess);
    assert.equal(await processor.process("evt_r", { force: true }), "processed");
  });

  it("esgota as tentativas, vira dead e reprocess recupera", async () => {
    let fail = true;
    const { processor, store, clock, logger } = setup(
      async () => {
        if (fail) throw new Error("sempre");
      },
      { maxAttempts: 3 },
    );
    await processor.receive(input("evt_d"));
    assert.equal(await processor.process("evt_d"), "retry_scheduled");
    clock.advance(60_000);
    assert.equal(await processor.process("evt_d"), "retry_scheduled");
    clock.advance(120_000);
    assert.equal(await processor.process("evt_d"), "dead");
    assert.equal((await store.get("evt_d"))?.status, "dead");
    assert.ok(logger.entries.some((e) => e.level === "error" && e.fields.eventId === "evt_d"));
    clock.advance(10_000_000);
    assert.equal((await processor.processDue()).processed, 0, "dead não volta sozinho");

    fail = false;
    assert.equal(await processor.reprocess("evt_d"), "processed");
    assert.equal(await processor.reprocess("evt_d"), "not_resettable");
    assert.equal(await processor.reprocess("nao_existe"), "not_found");
  });

  it("respeita a ordem: evento posterior da mesma cobrança espera o anterior", async () => {
    let failFirst = true;
    const order: string[] = [];
    const store = new InMemoryWebhookEventStore();
    const clock = new ManualClock();
    const processor = createWebhookProcessor<PaymentEvent>({
      store,
      clock,
      handlers: {
        CREATED: async () => {
          if (failFirst) throw new Error("x");
          order.push("CREATED");
        },
        PAID: async () => {
          order.push("PAID");
        },
      },
    });
    const created = { ...paid(), kind: "CREATED" as const, eventId: "evt_a" };
    await processor.receive(input("evt_a", created));
    clock.advance(1);
    await processor.receive(input("evt_b", paid()));
    assert.equal(await processor.process("evt_a"), "retry_scheduled");
    assert.equal(await processor.process("evt_b"), "skipped", "PAID espera o CREATED");
    failFirst = false;
    clock.advance(60_000);
    const s = await processor.processDue();
    assert.equal(s.processed, 2);
    assert.deepEqual(order, ["CREATED", "PAID"]);
  });

  it("tipo sem handler é concluído", async () => {
    const { processor, store } = setup(async () => {});
    const ev = { ...paid(), kind: "OVERDUE" as const };
    await processor.receive(input("evt_o", ev));
    assert.equal(await processor.process("evt_o"), "processed");
    assert.equal((await store.get("evt_o"))?.status, "processed");
  });

  it("trava vencida durante o handler: o atrasado não grava (lost_lock)", async () => {
    const store = new InMemoryWebhookEventStore();
    const clock = new ManualClock();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let n = 0;
    const processor = createWebhookProcessor<PaymentEvent>({
      store,
      clock,
      lockMs: 1000,
      handlers: {
        PAID: async () => {
          n++;
          if (n === 1) await gate;
        },
      },
    });
    await processor.receive(input("evt_l"));
    const slow = processor.process("evt_l");
    await new Promise((r) => setTimeout(r, 1));
    clock.advance(1000);
    assert.equal(await processor.process("evt_l"), "processed", "segundo worker assume");
    release();
    assert.equal(await slow, "lost_lock");
    assert.equal(n, 2);
  });

  it("rejeita evento sem id e devolve store_unavailable se o banco cai", async () => {
    const { processor } = setup(async () => {});
    const bad = await processor.receive({ ...input("x"), id: "  " });
    assert.ok(!bad.ok && bad.error.code === "invalid_event");

    const broken = new InMemoryWebhookEventStore();
    const failing: WebhookEventStore = Object.assign(Object.create(broken), {
      insertIfAbsent: async () => {
        throw new Error("conexão recusada");
      },
      claim: async () => {
        throw new Error("conexão recusada");
      },
    });
    const p = createWebhookProcessor<PaymentEvent>({ store: failing, handlers: {} });
    const r = await p.receive(input("evt_x"));
    assert.ok(!r.ok && r.error.code === "store_unavailable");
    assert.equal(await p.process("evt_x"), "skipped");
  });

  it("processDue com JobLock não roda em paralelo", async () => {
    const store = new InMemoryWebhookEventStore();
    const lock = new InMemoryJobLock();
    const processor = createWebhookProcessor<PaymentEvent>({
      store,
      lock,
      handlers: {},
    });
    const [a, b] = await Promise.all([processor.processDue(), processor.processDue()]);
    assert.equal([a.ran, b.ran].filter(Boolean).length, 1);
  });

  it("purge apaga processados além da retenção", async () => {
    const { processor, clock } = setup(async () => {});
    await processor.receive(input("evt_p"));
    await processor.process("evt_p");
    assert.equal(await processor.purge(), 0);
    clock.advance(31 * 24 * 60 * 60_000);
    assert.equal(await processor.purge(), 1);
  });

  it("valida a configuração", () => {
    assert.throws(
      () =>
        createWebhookProcessor({
          store: new InMemoryWebhookEventStore(),
          handlers: {},
          maxAttempts: 0,
        }),
      RangeError,
    );
  });
});
