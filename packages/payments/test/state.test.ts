import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  eventToConverge,
  nextPaymentState,
  PAYMENT_EVENT_KINDS,
  PAYMENT_STATES,
  type PaymentState,
} from "@patitow/payments";

describe("nextPaymentState", () => {
  it("caminho feliz: criada, vencida, paga, estornada", () => {
    let s: PaymentState | null = null;
    for (const [kind, expected] of [
      ["CREATED", "PENDING"],
      ["OVERDUE", "OVERDUE"],
      ["PAID", "PAID"],
      ["REFUNDED", "REFUNDED"],
    ] as const) {
      const t = nextPaymentState(s, kind);
      assert.equal(t.outcome, "applied", kind);
      assert.equal(t.changed, true);
      assert.equal(t.state, expected);
      s = t.state;
    }
  });

  it("é idempotente: o mesmo evento duas vezes vira duplicate", () => {
    for (const state of PAYMENT_STATES) {
      for (const kind of PAYMENT_EVENT_KINDS) {
        const first = nextPaymentState(state, kind);
        const second = nextPaymentState(first.state, kind);
        assert.equal(second.changed, false, `${state} + ${kind} 2x`);
      }
    }
  });

  it("nunca devolve estado fora da lista e só muda com applied", () => {
    for (const state of [null, ...PAYMENT_STATES]) {
      for (const kind of PAYMENT_EVENT_KINDS) {
        const t = nextPaymentState(state, kind);
        assert.ok(t.state === null || PAYMENT_STATES.includes(t.state));
        assert.equal(t.changed, t.outcome === "applied");
        if (!t.changed) assert.equal(t.state, state);
      }
    }
  });

  it("eventos atrasados são stale, não regridem o estado", () => {
    assert.equal(nextPaymentState("PAID", "OVERDUE").outcome, "stale");
    assert.equal(nextPaymentState("PAID", "CREATED").outcome, "stale");
    assert.equal(nextPaymentState("REFUNDED", "CARD_REFUSED").outcome, "stale");
  });

  it("transições proibidas são rejected", () => {
    assert.equal(nextPaymentState("PAID", "CANCELLED").outcome, "rejected");
    assert.equal(nextPaymentState("PENDING", "REFUNDED").outcome, "rejected");
    assert.equal(nextPaymentState("CANCELLED", "REFUNDED").outcome, "rejected");
    assert.equal(nextPaymentState("PENDING", "CHARGEBACK_REVERSED").outcome, "rejected");
  });

  it("dinheiro recebido vence cancelamento local", () => {
    assert.deepEqual(nextPaymentState("CANCELLED", "PAID"), {
      state: "PAID",
      changed: true,
      outcome: "applied",
    });
  });

  it("chargeback revertido volta a paga e o PAID seguinte é duplicate", () => {
    const t = nextPaymentState("REFUNDED", "CHARGEBACK_REVERSED");
    assert.equal(t.state, "PAID");
    assert.equal(nextPaymentState(t.state, "PAID").outcome, "duplicate");
  });

  it("UNDONE volta paga para pendente; CARD_REFUSED cancela", () => {
    assert.equal(nextPaymentState("PAID", "UNDONE").state, "PENDING");
    assert.equal(nextPaymentState("PENDING", "CARD_REFUSED").state, "CANCELLED");
  });

  it("devolução parcial não muda estado; SUBSCRIPTION_ENDED não se aplica à cobrança", () => {
    assert.equal(nextPaymentState("PAID", "PARTIALLY_REFUNDED").outcome, "no_state_change");
    assert.equal(nextPaymentState("PENDING", "PARTIALLY_REFUNDED").outcome, "rejected");
    assert.equal(nextPaymentState("PAID", "SUBSCRIPTION_ENDED").outcome, "not_applicable");
  });
});

describe("eventToConverge", () => {
  it("leva o estado local ao remoto, e o evento é aplicável", () => {
    const remotes = ["PENDING", "OVERDUE", "PAID", "REFUNDED", "CANCELLED"] as const;
    for (const local of [null, ...PAYMENT_STATES]) {
      for (const remote of remotes) {
        const kind = eventToConverge(local, remote);
        if (kind === null) continue;
        const t = nextPaymentState(local, kind);
        assert.equal(t.outcome, "applied", `${local} -> ${remote} via ${kind}`);
      }
    }
  });

  it("casos principais", () => {
    assert.equal(eventToConverge("PENDING", "PAID"), "PAID");
    assert.equal(eventToConverge("PAID", "PAID"), null);
    assert.equal(eventToConverge("PAID", "PENDING"), "UNDONE");
    assert.equal(eventToConverge("REFUNDED", "PAID"), "CHARGEBACK_REVERSED");
    assert.equal(eventToConverge("PAID", "CANCELLED"), null);
    assert.equal(eventToConverge("PENDING", "OTHER"), null);
  });
});
