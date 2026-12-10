import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatBrPhone, normalizeBrPhone, obscureBrPhone } from "../src/index.ts";

describe("telefone BR", () => {
  it("normaliza celular em vários formatos para E.164", () => {
    for (const input of [
      "(81) 99999-8888",
      "81999998888",
      "+55 81 99999-8888",
      "5581999998888",
      "+5581999998888",
      "081 99999-8888",
      " 55 (81) 9 9999 8888 ",
    ]) {
      assert.deepEqual(normalizeBrPhone(input), {
        e164: "+5581999998888",
        ddd: "81",
        number: "999998888",
        mobile: true,
      });
    }
  });

  it("normaliza fixo", () => {
    assert.deepEqual(normalizeBrPhone("(81) 3333-4444"), {
      e164: "+558133334444",
      ddd: "81",
      number: "33334444",
      mobile: false,
    });
    assert.equal(normalizeBrPhone("+55 11 2345-6789")?.e164, "+551123456789");
  });

  it("acrescenta o nono dígito em celular antigo de 8 dígitos", () => {
    assert.equal(normalizeBrPhone("(81) 9999-8888")?.e164, "+5581999998888");
  });

  it("DDD 55 (RS) com 11 dígitos não é confundido com o código do país", () => {
    assert.equal(normalizeBrPhone("55991234567")?.e164, "+5555991234567");
    assert.equal(normalizeBrPhone("5555991234567")?.e164, "+5555991234567");
  });

  it("rejeita DDD inexistente, tamanho errado, outro país e número inválido", () => {
    assert.equal(normalizeBrPhone("(10) 99999-8888"), null);
    assert.equal(normalizeBrPhone("(20) 99999-8888"), null);
    assert.equal(normalizeBrPhone("99999-8888"), null);
    assert.equal(normalizeBrPhone("81 9999-888"), null);
    assert.equal(normalizeBrPhone("+1 415 555 2671"), null);
    assert.equal(normalizeBrPhone("81 89999-8888"), null, "celular de 9 dígitos começa com 9");
    assert.equal(normalizeBrPhone("81 1333-4444"), null);
    assert.equal(normalizeBrPhone(""), null);
    assert.equal(normalizeBrPhone("abc"), null);
  });

  it("formata e oculta", () => {
    assert.equal(formatBrPhone("+5581999998888"), "(81) 99999-8888");
    assert.equal(formatBrPhone("8133334444"), "(81) 3333-4444");
    assert.equal(formatBrPhone("lixo"), "lixo");
    assert.equal(obscureBrPhone("81999998888"), "(81) *****-8888");
    assert.equal(obscureBrPhone("lixo"), null);
  });
});
