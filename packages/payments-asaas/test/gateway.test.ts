import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PaymentGatewayError } from "@patitow/payments";
import { createAsaasClient, createAsaasGateway } from "@patitow/payments-asaas";

type Call = { method: string; url: URL; headers: Record<string, string>; body: unknown };
type Reply = { status?: number; json?: unknown; throws?: Error };

/** fetch simulado: responde por "MÉTODO caminho" (sem query) e grava as chamadas. */
function fakeFetch(routes: Record<string, Reply | Reply[]>) {
  const calls: Call[] = [];
  const queues = new Map(
    Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]),
  );
  const impl = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = init.headers as Record<string, string>;
    calls.push({
      method,
      url,
      headers,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const key = `${method} ${url.pathname.replace(/^\/v3/, "")}`;
    const queue = queues.get(key);
    const reply = queue && (queue.length > 1 ? queue.shift() : queue[0]);
    if (!reply)
      return new Response(JSON.stringify({ errors: [{ code: "not_found" }] }), { status: 404 });
    if (reply.throws) throw reply.throws;
    return new Response(reply.json === undefined ? "" : JSON.stringify(reply.json), {
      status: reply.status ?? 200,
    });
  }) as typeof fetch;
  return { impl, calls };
}

const KEY = "$aact_hmlg_chave-de-teste";
const BASE = "https://api-sandbox.asaas.com/v3/";

function gateway(routes: Record<string, Reply | Reply[]>, extra: Record<string, unknown> = {}) {
  const f = fakeFetch(routes);
  const gw = createAsaasGateway({ apiKey: KEY, baseUrl: BASE, fetch: f.impl, ...extra });
  return { gw, calls: f.calls };
}

const timeout = () => Object.assign(new Error("timeout"), { name: "TimeoutError" });

describe("cliente Asaas", () => {
  it("manda access_token, User-Agent e JSON; GET sem corpo", async () => {
    const { gw, calls } = gateway({ "GET /customers": { json: { data: [] } } });
    assert.equal(await gw.findCustomerId("cliente-1"), null);
    const c = calls[0] as Call;
    assert.equal(c.url.origin + c.url.pathname, "https://api-sandbox.asaas.com/v3/customers");
    assert.equal(c.url.searchParams.get("externalReference"), "cliente-1");
    assert.equal(c.headers.access_token, KEY);
    assert.ok(c.headers["User-Agent"]);
    assert.equal(c.headers.Authorization, undefined);
    assert.equal(c.body, undefined);
  });

  it("exige chave e URL", () => {
    assert.throws(() => createAsaasClient({ apiKey: " ", baseUrl: BASE }));
    assert.throws(() => createAsaasClient({ apiKey: KEY, baseUrl: "" }));
  });

  it("erros viram PaymentGatewayError com motivo genérico, sem a descrição do Asaas", async () => {
    const cases: [Reply, string][] = [
      [
        { status: 400, json: { errors: [{ code: "invalid_value", description: "valor x" }] } },
        "invalid_request",
      ],
      [{ status: 401 }, "unauthorized"],
      [{ status: 404 }, "not_found"],
      [{ status: 422 }, "rejected"],
      [{ status: 503 }, "unavailable"],
      [{ status: 302 }, "unavailable"],
      [{ throws: new TypeError("fetch failed") }, "unavailable"],
      [{ throws: timeout() }, "timeout"],
    ];
    for (const [reply, reason] of cases) {
      const { gw } = gateway({ "GET /payments/pay_1": reply });
      const error = await gw.getCharge("pay_1").then(
        () => null,
        (e: unknown) => e,
      );
      assert.ok(error instanceof PaymentGatewayError, reason);
      assert.equal(error.reason, reason);
      assert.equal(error.provider, "asaas");
      assert.equal(error.operation, "getPayment");
      assert.ok(!error.message.includes("valor x"));
      if (reason === "invalid_request") assert.deepEqual(error.providerCodes, ["invalid_value"]);
    }
  });
});

describe("gateway Asaas", () => {
  it("cria cliente com notificationDisabled e telefone separado", async () => {
    const { gw, calls } = gateway({ "POST /customers": { json: { id: "cus_1" } } });
    assert.deepEqual(
      await gw.createCustomer({
        name: "Cliente Teste",
        email: "cliente@exemplo.test",
        phone: "+55 (11) 98888-7777",
        externalReference: "user-1",
        taxId: "00000000000",
      }),
      { id: "cus_1" },
    );
    assert.deepEqual(calls[0]?.body, {
      name: "Cliente Teste",
      externalReference: "user-1",
      notificationDisabled: true,
      email: "cliente@exemplo.test",
      cpfCnpj: "00000000000",
      mobilePhone: "11988887777",
    });
  });

  it("telefone fixo vai em phone; inválido é omitido; notificationDisabled pode ser desligado", async () => {
    const { gw, calls } = gateway(
      { "POST /customers": { json: { id: "cus_2" } } },
      { notificationDisabled: false },
    );
    await gw.createCustomer({ name: "A", phone: "(11) 3333-4444", externalReference: "u2" });
    await gw.createCustomer({ name: "B", phone: "123", externalReference: "u3" });
    assert.deepEqual(calls[0]?.body, {
      name: "A",
      externalReference: "u2",
      notificationDisabled: false,
      phone: "1133334444",
    });
    assert.equal(((calls[1] as Call).body as Record<string, unknown>).phone, undefined);
    assert.equal(((calls[1] as Call).body as Record<string, unknown>).mobilePhone, undefined);
  });

  it("findCustomerId confere a referência e ignora removidos", async () => {
    const { gw } = gateway({
      "GET /customers": {
        json: {
          data: [
            { id: "cus_x", externalReference: "outro" },
            { id: "cus_d", externalReference: "user-1", deleted: true },
            { id: "cus_ok", externalReference: "user-1" },
          ],
        },
      },
    });
    assert.equal(await gw.findCustomerId("user-1"), "cus_ok");
  });

  it("cobrança converte centavos para reais na borda", async () => {
    const { gw, calls } = gateway({
      "POST /payments": { json: { id: "pay_1", invoiceUrl: "https://pagar.exemplo.test/i/1" } },
    });
    const charge = await gw.createCharge({
      customerId: "cus_1",
      amountCents: 2490,
      method: "PIX",
      dueDate: "2026-02-10",
      externalReference: "pedido-1",
      description: "Plano",
    });
    assert.deepEqual(charge, { id: "pay_1", checkoutUrl: "https://pagar.exemplo.test/i/1" });
    assert.equal(((calls[0] as Call).body as { value: number }).value, 24.9);
    await assert.rejects(
      gw.createCharge({
        customerId: "c",
        amountCents: 10.5,
        method: "PIX",
        dueDate: "2026-02-10",
        externalReference: "x",
      }),
      RangeError,
    );
  });

  it("getCharge normaliza status, valor em centavos e URL só https", async () => {
    const { gw } = gateway({
      "GET /payments/pay_1": {
        json: {
          id: "pay_1",
          status: "RECEIVED",
          value: 147,
          dueDate: "2026-02-10",
          subscription: "sub_1",
          invoiceUrl: "http://inseguro.test",
          externalReference: "pedido-1",
        },
      },
      "GET /payments/pay_2": { json: { id: "pay_2", status: "PENDING", deleted: true } },
      "GET /payments/pay_3": { json: { id: "pay_3", status: "DUNNING_REQUESTED", value: 1.005 } },
      "GET /payments/pay_4": { json: { status: "PENDING" } },
    });
    assert.deepEqual(await gw.getCharge("pay_1"), {
      id: "pay_1",
      checkoutUrl: null,
      status: "PAID",
      amountCents: 14700,
      dueDate: "2026-02-10",
      subscriptionId: "sub_1",
      externalReference: "pedido-1",
    });
    assert.equal((await gw.getCharge("pay_2")).status, "CANCELLED");
    const odd = await gw.getCharge("pay_3");
    assert.equal(odd.status, "OTHER");
    assert.equal(odd.amountCents, null, "mais de 2 casas não vira centavo arredondado");
    await assert.rejects(
      gw.getCharge("pay_4"),
      (e: unknown) => e instanceof PaymentGatewayError && e.reason === "invalid_response",
    );
  });

  it("cancelCharge e cancelSubscription aceitam já removido (404)", async () => {
    const { gw, calls } = gateway({
      "DELETE /payments/pay_1": { status: 404 },
      "DELETE /subscriptions/sub_1": { json: { deleted: true } },
    });
    await gw.cancelCharge("pay_1");
    await gw.cancelSubscription("sub_1");
    assert.equal(calls.length, 2);
    const { gw: gw2 } = gateway({ "DELETE /payments/pay_1": { status: 500 } });
    await assert.rejects(gw2.cancelCharge("pay_1"), PaymentGatewayError);
  });

  it("refund total sem valor e parcial em reais; id é escapado no caminho", async () => {
    const { gw, calls } = gateway({
      "POST /payments/pay_1/refund": { json: { id: "pay_1" } },
      "POST /payments/a%2Fb/refund": { json: { id: "a/b" } },
    });
    await gw.refundCharge("pay_1");
    await gw.refundCharge("pay_1", 1000);
    await gw.refundCharge("a/b");
    assert.deepEqual(calls[0]?.body, {});
    assert.deepEqual(calls[1]?.body, { value: 10 });
    assert.equal(calls[2]?.url.pathname, "/v3/payments/a%2Fb/refund");
  });

  const subInput = {
    customerId: "cus_1",
    amountCents: 4990,
    cycle: "SEMIANNUAL" as const,
    method: "CREDIT_CARD" as const,
    nextDueDate: "2026-02-01",
    externalReference: "assinatura-1",
    description: "Plano semestral",
    cardToken: "tok-cartao-teste",
  };

  it("createSubscription consulta antes e cria com timeout longo e ciclo traduzido", async () => {
    const { gw, calls } = gateway({
      "GET /subscriptions": {
        json: {
          data: [{ id: "sub_old", externalReference: "assinatura-1", status: "INACTIVE" }],
          hasMore: false,
        },
      },
      "POST /subscriptions": { json: { id: "sub_new" } },
    });
    assert.deepEqual(await gw.createSubscription(subInput), { id: "sub_new", reused: false });
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.url.searchParams.get("customer"), "cus_1");
    assert.deepEqual(calls[1]?.body, {
      customer: "cus_1",
      billingType: "CREDIT_CARD",
      value: 49.9,
      cycle: "SEMIANNUALLY",
      nextDueDate: "2026-02-01",
      externalReference: "assinatura-1",
      description: "Plano semestral",
      creditCardToken: "tok-cartao-teste",
    });
  });

  it("createSubscription reaproveita a ativa com a mesma referência (sem POST)", async () => {
    const { gw, calls } = gateway({
      "GET /subscriptions": {
        json: {
          data: [
            {
              id: "sub_1",
              externalReference: "assinatura-1",
              status: "ACTIVE",
              value: 49.9,
              cycle: "SEMIANNUALLY",
              billingType: "CREDIT_CARD",
            },
          ],
        },
      },
    });
    assert.deepEqual(await gw.createSubscription(subInput), { id: "sub_1", reused: true });
    assert.ok(calls.every((c) => c.method === "GET"));
  });

  it("timeout na criação: confere de novo e devolve a que o Asaas criou", async () => {
    const { gw } = gateway({
      "GET /subscriptions": [
        { json: { data: [] } },
        {
          json: { data: [{ id: "sub_late", externalReference: "assinatura-1", status: "ACTIVE" }] },
        },
      ],
      "POST /subscriptions": { throws: timeout() },
    });
    assert.deepEqual(await gw.createSubscription(subInput), { id: "sub_late", reused: true });
  });

  it("timeout sem assinatura criada propaga o erro; sem referência é recusado", async () => {
    const { gw } = gateway({
      "GET /subscriptions": { json: { data: [] } },
      "POST /subscriptions": { throws: timeout() },
    });
    await assert.rejects(
      gw.createSubscription(subInput),
      (e: unknown) => e instanceof PaymentGatewayError && e.reason === "timeout",
    );
    await assert.rejects(
      gw.createSubscription({ ...subInput, externalReference: " " }),
      (e: unknown) => e instanceof PaymentGatewayError && e.reason === "invalid_request",
    );
  });

  it("findSubscriptions pagina e normaliza", async () => {
    const { gw, calls } = gateway({
      "GET /subscriptions": [
        {
          json: {
            data: [{ id: "s1", status: "ACTIVE", cycle: "MONTHLY", billingType: "PIX", value: 10 }],
            hasMore: true,
          },
        },
        {
          json: {
            data: [{ id: "s2", status: "ACTIVE", deleted: true }, { semId: true }],
            hasMore: false,
          },
        },
      ],
    });
    const subs = await gw.findSubscriptions("cus_1");
    assert.deepEqual(subs, [
      {
        id: "s1",
        externalReference: null,
        amountCents: 1000,
        cycle: "MONTHLY",
        method: "PIX",
        nextDueDate: null,
        active: true,
      },
      {
        id: "s2",
        externalReference: null,
        amountCents: null,
        cycle: null,
        method: null,
        nextDueDate: null,
        active: false,
      },
    ]);
    assert.equal(calls[1]?.url.searchParams.get("offset"), "100");
  });

  it("listSubscriptionCharges devolve as cobranças da assinatura", async () => {
    const { gw } = gateway({
      "GET /subscriptions/sub_1/payments": {
        json: { data: [{ id: "pay_1", status: "OVERDUE", value: 49.9 }] },
      },
    });
    const list = await gw.listSubscriptionCharges("sub_1");
    assert.equal(list[0]?.status, "OVERDUE");
    assert.equal(list[0]?.amountCents, 4990);
  });

  it("nota fiscal: POST e, se já existe (400), PUT; aplicada na criação quando configurada", async () => {
    const settings = { municipalServiceName: "Serviço de teste", observations: "obs" };
    const { gw, calls } = gateway(
      {
        "GET /subscriptions": { json: { data: [] } },
        "POST /subscriptions": { json: { id: "sub_9" } },
        "POST /subscriptions/sub_9/invoiceSettings": {
          status: 400,
          json: { errors: [{ code: "invalid_action" }] },
        },
        "PUT /subscriptions/sub_9/invoiceSettings": { json: {} },
      },
      { invoiceSettings: settings },
    );
    const pixInput = { ...subInput, method: "PIX" as const };
    delete (pixInput as { cardToken?: string }).cardToken;
    assert.deepEqual(await gw.createSubscription(pixInput), { id: "sub_9", reused: false });
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url.pathname}`),
      [
        "GET /v3/subscriptions",
        "POST /v3/subscriptions",
        "POST /v3/subscriptions/sub_9/invoiceSettings",
        "PUT /v3/subscriptions/sub_9/invoiceSettings",
      ],
    );
    assert.deepEqual(calls[3]?.body, settings);
  });
});
