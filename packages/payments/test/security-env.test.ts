import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  constantTimeEqual,
  type GatewayEnvRules,
  headerValue,
  isSourceIpAllowed,
  validateGatewayEnv,
} from "@patitow/payments";

describe("constantTimeEqual", () => {
  it("compara conteúdo e tamanho", () => {
    assert.equal(constantTimeEqual("segredo-de-teste", "segredo-de-teste"), true);
    assert.equal(constantTimeEqual("segredo-de-teste", "segredo-de-testX"), false);
    assert.equal(constantTimeEqual("curto", "segredo-de-teste"), false);
    assert.equal(constantTimeEqual("segredo-de-teste-maior", "segredo-de-teste"), false);
    assert.equal(constantTimeEqual("ção", "ção"), true);
  });

  it("vazio ou ausente nunca confere (fechado)", () => {
    assert.equal(constantTimeEqual("", ""), false);
    assert.equal(constantTimeEqual("a", ""), false);
    assert.equal(constantTimeEqual(undefined, "a"), false);
    assert.equal(constantTimeEqual(null, null), false);
  });

  it("headerValue pega o primeiro valor", () => {
    assert.equal(headerValue("a"), "a");
    assert.equal(headerValue(["b", "c"]), "b");
    assert.equal(headerValue(undefined), null);
    assert.equal(headerValue([]), null);
  });
});

describe("isSourceIpAllowed", () => {
  it("lista vazia desliga a checagem", () => {
    assert.equal(isSourceIpAllowed("203.0.113.9", []), true);
  });

  it("IP exato, IPv4 mapeado e CIDR", () => {
    const list = ["203.0.113.10", "198.51.100.0/24", "2001:db8::1"];
    assert.equal(isSourceIpAllowed("203.0.113.10", list), true);
    assert.equal(isSourceIpAllowed("::ffff:203.0.113.10", list), true);
    assert.equal(isSourceIpAllowed("198.51.100.77", list), true);
    assert.equal(isSourceIpAllowed("198.51.101.1", list), false);
    assert.equal(isSourceIpAllowed("2001:DB8::1", list), true);
    assert.equal(isSourceIpAllowed("203.0.113.11", list), false);
    assert.equal(isSourceIpAllowed("", list), false);
    assert.equal(isSourceIpAllowed(undefined, list), false);
    assert.equal(isSourceIpAllowed("10.0.0.1", ["10.0.0.0/33"]), false);
    assert.equal(isSourceIpAllowed("10.9.9.9", ["0.0.0.0/0"]), true);
  });
});

const rules: GatewayEnvRules = {
  provider: "fake",
  productionKeyPrefixes: ["live_"],
  sandboxKeyPrefixes: ["test_"],
  productionHosts: ["api.fake.test"],
  sandboxHosts: ["sandbox.fake.test"],
};
const TOKEN = "t".repeat(32);

describe("validateGatewayEnv", () => {
  it("produção correta passa", () => {
    const r = validateGatewayEnv(
      {
        production: true,
        apiKey: "live_x",
        baseUrl: "https://api.fake.test/v1",
        webhookToken: TOKEN,
      },
      rules,
    );
    assert.ok(r.ok);
  });

  it("produção com chave/URL de sandbox e token curto falha, sem vazar o valor", () => {
    const r = validateGatewayEnv(
      {
        production: true,
        apiKey: "test_valor-secreto",
        baseUrl: "https://sandbox.fake.test/v1",
        webhookToken: "curto",
      },
      rules,
    );
    assert.ok(!r.ok);
    assert.deepEqual(
      r.error.map((i) => i.code),
      ["not_production_key", "not_production_url", "short_webhook_token"],
    );
    assert.ok(!JSON.stringify(r.error).includes("valor-secreto"));
  });

  it("produção sem nada lista os ausentes", () => {
    const r = validateGatewayEnv(
      { production: true, apiKey: undefined, baseUrl: "", webhookToken: "  " },
      rules,
    );
    assert.ok(!r.ok);
    assert.deepEqual(
      r.error.map((i) => `${i.field}:${i.code}`),
      ["apiKey:missing", "baseUrl:missing", "webhookToken:missing"],
    );
  });

  it("URL http ou inválida", () => {
    const http = validateGatewayEnv(
      {
        production: false,
        apiKey: "test_x",
        baseUrl: "http://sandbox.fake.test",
        webhookToken: "",
      },
      rules,
    );
    assert.ok(!http.ok && http.error[0]?.code === "not_https");
    const bad = validateGatewayEnv(
      { production: false, apiKey: "test_x", baseUrl: "não é url", webhookToken: "" },
      rules,
    );
    assert.ok(!bad.ok && bad.error[0]?.code === "invalid_url");
  });

  it("fora de produção: chave e URL de ambientes diferentes falham", () => {
    const r = validateGatewayEnv(
      {
        production: false,
        apiKey: "live_x",
        baseUrl: "https://sandbox.fake.test",
        webhookToken: "",
      },
      rules,
    );
    assert.ok(!r.ok && r.error[0]?.code === "key_url_mismatch");
    const okSandbox = validateGatewayEnv(
      {
        production: false,
        apiKey: "test_x",
        baseUrl: "https://sandbox.fake.test",
        webhookToken: "",
      },
      rules,
    );
    assert.ok(okSandbox.ok);
  });
});
