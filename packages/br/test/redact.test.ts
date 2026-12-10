import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_REDACT_INPUT, redact, shortError } from "../src/index.ts";

describe("redact", () => {
  it("mascara e-mail", () => {
    assert.equal(
      redact("falha para maria.silva+x@exemplo.com.br agora"),
      "falha para [email] agora",
    );
  });

  it("mascara CPF com e sem pontuação", () => {
    assert.equal(redact("cpf 529.982.247-25 inválido"), "cpf [cpf] inválido");
    assert.equal(redact("cpf 52998224725 inválido"), "cpf [cpf] inválido");
  });

  it("mascara CNPJ numérico e alfanumérico", () => {
    assert.equal(redact("cnpj 11.222.333/0001-81"), "cnpj [cnpj]");
    assert.equal(redact("cnpj 11222333000181"), "cnpj [cnpj]");
    assert.equal(redact("cnpj 12.ABC.345/01DE-35"), "cnpj [cnpj]");
  });

  it("mascara telefone em formatos comuns", () => {
    assert.equal(redact("ligar (81) 99999-8888 já"), "ligar [telefone] já");
    assert.equal(redact("ligar +55 81 99999-8888 já"), "ligar [telefone] já");
    assert.equal(redact("ligar 81999998888 já"), "ligar [telefone] já");
    assert.equal(redact("fixo (81) 3333-4444"), "fixo [telefone]");
  });

  it("mascara números longos (cartão, conta, protocolo)", () => {
    assert.equal(redact("cartão 4111 1111 1111 1111 recusado"), "cartão [num] recusado");
    assert.equal(redact("protocolo 123456789012345678"), "protocolo [num]");
  });

  it("não mexe em números curtos nem em texto comum", () => {
    assert.equal(
      redact("HTTP 500 em 3 tentativas, ano 2026"),
      "HTTP 500 em 3 tentativas, ano 2026",
    );
    assert.equal(redact("internationalization"), "internationalization");
  });

  it("combina vários dados e colapsa espaços", () => {
    assert.equal(
      redact("  user a@b.co\n cpf 529.982.247-25   tel (81) 99999-8888 "),
      "user [email] cpf [cpf] tel [telefone]",
    );
  });

  it("respeita maxLength", () => {
    assert.equal(redact("abcdefghij", { maxLength: 4 }), "abcd");
    assert.equal(redact("abc", { maxLength: 10 }), "abc");
  });

  it("string vazia", () => {
    assert.equal(redact(""), "");
  });
});

describe("shortError", () => {
  it("usa nome e mensagem sem dado pessoal", () => {
    const err = new TypeError("não achou joao@x.com cpf 529.982.247-25");
    assert.equal(shortError(err), "TypeError: não achou [email] cpf [cpf]");
  });

  it("aceita valor que não é Error e corta o tamanho", () => {
    assert.equal(shortError("boom"), "Error: boom");
    assert.equal(shortError(new Error("x".repeat(500))).length, 200);
    assert.equal(shortError(null, 10), "Error: nul");
  });
});

describe("redact: entrada hostil", () => {
  it("texto gigante sem espaço ou @ termina rápido (sem custo quadrático)", () => {
    const start = Date.now();
    redact("a".repeat(2_000_000));
    redact("1 ".repeat(1_000_000));
    redact(`${"a".repeat(1_000_000)}@`);
    assert.ok(Date.now() - start < 1500, "demorou demais");
  });

  it("descarta a cauda além do limite, sem devolver dado pessoal", () => {
    const out = redact(`${"x".repeat(MAX_REDACT_INPUT)} cpf 123.456.789-09 a@b.com`);
    assert.ok(out.length <= MAX_REDACT_INPUT);
    assert.ok(!out.includes("123.456"));
  });

  it("não deixa e-mail ou número cortado ao meio na borda do limite", () => {
    const filler = "x ".repeat((MAX_REDACT_INPUT - 14) / 2);
    const out = redact(`${filler}maria.silva@exemplo.com.br`);
    assert.ok(!out.includes("maria"), out.slice(-30));
    const out2 = redact(`${filler}4111 1111 1111 1111 1111`);
    assert.ok(!/\d{3}/.test(out2.slice(-30)), out2.slice(-30));
  });

  it("e-mail e número maiores que qualquer limite são mascarados por inteiro", () => {
    assert.equal(redact(`${"a".repeat(200)}@${"b".repeat(300)}.com`), "[email]");
    assert.equal(redact(`x ${"1".repeat(90)} y`), "x [num] y");
  });

  it("e-mail normal continua mascarado", () => {
    assert.equal(redact("falha para ana@exemplo.com.br agora"), "falha para [email] agora");
  });
});

describe("redact: JSON longo sem espaços", () => {
  it("não deixa e-mail ou CPF cortado no fim", () => {
    for (let pad = 0; pad < 400; pad += 7) {
      const json = `${'{"a":"x"}'.repeat(900)}${"y".repeat(pad)}{"email":"joao.silva115@example.com","cpf":"123.456.789-09"}`;
      for (const cutAt of [8100, 8150, 8185, 8192, 9000]) {
        const out = redact(json.slice(0, cutAt) + json.slice(cutAt));
        assert.ok(!/joao|silva|@exam|123\.456|456\.78/.test(out), out.slice(-60));
      }
    }
  });

  it("sem nenhum separador devolve só o marcador", () => {
    assert.equal(redact("a".repeat(MAX_REDACT_INPUT + 50)), "[truncado]");
  });
});
