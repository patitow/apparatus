import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createWebhookProcessor,
  nextPaymentState,
  type PaymentEvent,
  type PaymentState,
  PaymentWebhookPayloadError,
  paymentEventOrderKey,
} from "@patitow/payments";
import { InMemoryWebhookEventStore, ManualClock } from "@patitow/payments/testing";
import {
  ASAAS_EVENT_KIND,
  asaasEnvRules,
  createAsaasWebhookParser,
  validateAsaasEnv,
} from "@patitow/payments-asaas";

const TOKEN = "token-de-webhook-de-teste-com-32-chars!";
const parser = createAsaasWebhookParser({ webhookToken: TOKEN });

function body(event: string, payment: Record<string, unknown> = {}, id = "evt_teste_1") {
  return {
    id,
    event,
    dateCreated: "2026-02-01 10:00:00",
    payment: {
      object: "payment",
      id: "pay_1",
      customer: "cus_1",
      subscription: "sub_1",
      value: 49.9,
      dueDate: "2026-02-10",
      invoiceUrl: "https://pagar.exemplo.test/i/1",
      externalReference: "pedido-1",
      creditCard: {
        creditCardNumber: "0000",
        creditCardBrand: "TESTE",
        creditCardToken: "tok-segredo",
      },
      ...payment,
    },
  };
}

describe("autenticação do webhook", () => {
  it("token certo passa; errado, ausente ou vazio não", () => {
    assert.equal(parser.authenticate({ "asaas-access-token": TOKEN }), true);
    assert.equal(parser.authenticate({ "Asaas-Access-Token": TOKEN }), true);
    assert.equal(parser.authenticate({ "asaas-access-token": [TOKEN] }), true);
    assert.equal(parser.authenticate({ "asaas-access-token": `${TOKEN}x` }), false);
    assert.equal(parser.authenticate({}), false);
    assert.equal(
      createAsaasWebhookParser({ webhookToken: "" }).authenticate({ "asaas-access-token": "" }),
      false,
    );
  });
});

describe("parse do webhook", () => {
  it("PAYMENT_RECEIVED vira PAID em centavos, sem dado de cartão", () => {
    const parsed = parser.parse(body("PAYMENT_RECEIVED"));
    assert.deepEqual(parsed, {
      id: "evt_teste_1",
      event: {
        kind: "PAID",
        eventId: "evt_teste_1",
        provider: "asaas",
        chargeId: "pay_1",
        subscriptionId: "sub_1",
        amountCents: 4990,
        refundedCents: null,
        dueDate: "2026-02-10",
        checkoutUrl: "https://pagar.exemplo.test/i/1",
        externalReference: "pedido-1",
      },
    });
    assert.ok(!JSON.stringify(parsed).includes("tok-segredo"));
  });

  it("mapeia todos os tipos conhecidos e ignora os outros", () => {
    for (const [type, kind] of Object.entries(ASAAS_EVENT_KIND)) {
      const b = type.startsWith("SUBSCRIPTION_")
        ? {
            id: "evt_s",
            event: type,
            subscription: { id: "sub_1", externalReference: "assinatura-1" },
          }
        : body(type);
      assert.equal(parser.parse(b)?.event.kind, kind, type);
    }
    assert.equal(parser.parse(body("PAYMENT_REFUND_IN_PROGRESS")), null);
    assert.equal(parser.parse(body("PAYMENT_UPDATED")), null);
  });

  it("assinatura encerrada não tem cobrança", () => {
    const parsed = parser.parse({
      id: "evt_s",
      event: "SUBSCRIPTION_DELETED",
      subscription: { id: "sub_1" },
    });
    assert.equal(parsed?.event.chargeId, null);
    assert.equal(parsed?.event.subscriptionId, "sub_1");
  });

  it("devolução parcial soma só as concluídas", () => {
    const parsed = parser.parse(
      body("PAYMENT_PARTIALLY_REFUNDED", {
        refunds: [
          { status: "DONE", value: 10.1 },
          { status: "PENDING", value: 5 },
          { status: "DONE", value: 0.2 },
        ],
      }),
    );
    assert.equal(parsed?.event.refundedCents, 1030);
  });

  it("corpo malformado lança PaymentWebhookPayloadError", () => {
    for (const bad of [
      null,
      "texto",
      { event: "PAYMENT_RECEIVED", payment: { id: "pay_1" } },
      { id: "evt_1" },
      { id: "evt_1", event: "PAYMENT_RECEIVED" },
      { id: "evt_1", event: "PAYMENT_RECEIVED", payment: {} },
      { id: "evt_1", event: "SUBSCRIPTION_DELETED" },
      { id: "x".repeat(200), event: "PAYMENT_RECEIVED", payment: { id: "p" } },
    ]) {
      assert.throws(
        () => parser.parse(bad),
        PaymentWebhookPayloadError,
        JSON.stringify(bad)?.slice(0, 60),
      );
    }
  });
});

describe("fluxo ponta a ponta com o processador", () => {
  it("reentrega e entrega concorrente não aplicam duas vezes", async () => {
    const states = new Map<string, PaymentState | null>();
    const effects: string[] = [];
    const apply = async (e: PaymentEvent) => {
      const key = e.chargeId ?? "";
      const t = nextPaymentState(states.get(key) ?? null, e.kind);
      if (t.changed) {
        states.set(key, t.state);
        effects.push(`${e.kind}:${t.state}`);
      }
    };
    const processor = createWebhookProcessor<PaymentEvent>({
      store: new InMemoryWebhookEventStore(),
      clock: new ManualClock(),
      handlers: { CREATED: apply, PAID: apply },
    });
    const deliver = async (raw: unknown) => {
      const parsed = parser.parse(raw);
      if (!parsed) return;
      const r = await processor.receive({
        id: parsed.id,
        provider: "asaas",
        type: parsed.event.kind,
        payload: parsed.event,
        orderKey: paymentEventOrderKey(parsed.event),
      });
      if (r.ok && r.value.shouldProcess)
        await processor.process(r.value.id, { force: r.value.duplicate });
    };
    await deliver(body("PAYMENT_CREATED", {}, "evt_a"));
    await Promise.all([
      deliver(body("PAYMENT_RECEIVED", {}, "evt_b")),
      deliver(body("PAYMENT_RECEIVED", {}, "evt_b")),
      deliver(body("PAYMENT_CONFIRMED", {}, "evt_c")),
    ]);
    await deliver(body("PAYMENT_RECEIVED", {}, "evt_b"));
    assert.deepEqual(effects, ["CREATED:PENDING", "PAID:PAID"]);
  });
});

describe("validateAsaasEnv", () => {
  it("produção exige chave e URL de produção e token longo", () => {
    assert.ok(
      validateAsaasEnv({
        production: true,
        apiKey: "$aact_prod_exemplo",
        baseUrl: "https://api.asaas.com/v3",
        webhookToken: TOKEN,
      }).ok,
    );
    const r = validateAsaasEnv({
      production: true,
      apiKey: "$aact_hmlg_exemplo",
      baseUrl: "https://api-sandbox.asaas.com/v3",
      webhookToken: "curto",
    });
    assert.ok(!r.ok);
    assert.equal(r.error.length, 3);
  });

  it("sandbox com chave de produção falha; host antigo de sandbox é aceito", () => {
    const r = validateAsaasEnv({
      production: false,
      apiKey: "$aact_prod_exemplo",
      baseUrl: "https://sandbox.asaas.com/api/v3",
      webhookToken: undefined,
    });
    assert.ok(!r.ok && r.error[0]?.code === "key_url_mismatch");
    assert.ok(asaasEnvRules.sandboxHosts.includes("sandbox.asaas.com"));
  });
});
