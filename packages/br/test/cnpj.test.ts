import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanCnpj,
  formatCnpj,
  isValidCnpj,
  maskCnpjInput,
  normalizeCnpj,
  obscureCnpj,
} from "../src/index.ts";

describe("cnpj", () => {
  it("valida CNPJ numérico com e sem pontuação", () => {
    assert.equal(isValidCnpj("11.222.333/0001-81"), true);
    assert.equal(isValidCnpj("11222333000181"), true);
    assert.equal(isValidCnpj("11.222.333/0001-82"), false);
    assert.equal(isValidCnpj("11.222.333/0001-91"), false);
  });

  it("valida o CNPJ alfanumérico (exemplo oficial da Receita)", () => {
    assert.equal(isValidCnpj("12.ABC.345/01DE-35"), true);
    assert.equal(isValidCnpj("12ABC34501DE35"), true);
    assert.equal(isValidCnpj("12abc34501de35"), true, "minúsculas são normalizadas");
    assert.equal(isValidCnpj("12.ABC.345/01DE-36"), false);
    assert.equal(isValidCnpj("12.ABC.345/01DE-3A"), false, "verificadores são sempre numéricos");
  });

  it("rejeita todos os caracteres iguais, tamanho errado e lixo", () => {
    assert.equal(isValidCnpj("00000000000000"), false);
    assert.equal(isValidCnpj("11111111111111"), false);
    assert.equal(isValidCnpj("AAAAAAAAAAAAAA"), false);
    assert.equal(isValidCnpj("1122233300018"), false);
    assert.equal(isValidCnpj("112223330001811"), false);
    assert.equal(isValidCnpj(""), false);
    assert.equal(isValidCnpj("12.ABC.345/01D!-35"), false);
  });

  it("normaliza, limpa e formata", () => {
    assert.equal(normalizeCnpj("11.222.333/0001-81"), "11222333000181");
    assert.equal(normalizeCnpj("12.abc.345/01de-35"), "12ABC34501DE35");
    assert.equal(normalizeCnpj("11.222.333/0001-80"), null);
    assert.equal(cleanCnpj(" 11.222.333/0001-81 "), "11222333000181");
    assert.equal(formatCnpj("11222333000181"), "11.222.333/0001-81");
    assert.equal(formatCnpj("12abc34501de35"), "12.ABC.345/01DE-35");
    assert.equal(formatCnpj("123"), "123");
  });

  it("máscara progressiva e ocultação", () => {
    assert.equal(maskCnpjInput("1"), "1");
    assert.equal(maskCnpjInput("1122"), "11.22");
    assert.equal(maskCnpjInput("11222333"), "11.222.333");
    assert.equal(maskCnpjInput("112223330001"), "11.222.333/0001");
    assert.equal(maskCnpjInput("1122233300018"), "11.222.333/0001-8");
    assert.equal(maskCnpjInput("11222333000181999"), "11.222.333/0001-81");
    assert.equal(obscureCnpj("11.222.333/0001-81"), "**.***.***/0001-81");
    assert.equal(obscureCnpj("1"), null);
  });
});
