import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatCpf, isValidCpf, maskCpfInput, normalizeCpf, obscureCpf } from "../src/index.ts";

describe("cpf", () => {
  it("aceita CPF válido com e sem pontuação", () => {
    assert.equal(isValidCpf("529.982.247-25"), true);
    assert.equal(isValidCpf("52998224725"), true);
    assert.equal(isValidCpf(" 529 982 247 25 "), true);
  });

  it("rejeita todos os dígitos iguais, mesmo com verificadores 'corretos'", () => {
    for (let d = 0; d <= 9; d++) assert.equal(isValidCpf(String(d).repeat(11)), false);
    assert.equal(isValidCpf("111.111.111-11"), false);
  });

  it("rejeita dígito verificador errado, tamanho errado e lixo", () => {
    assert.equal(isValidCpf("529.982.247-24"), false);
    assert.equal(isValidCpf("529.982.247-35"), false);
    assert.equal(isValidCpf("5299822472"), false);
    assert.equal(isValidCpf("529982247255"), false);
    assert.equal(isValidCpf(""), false);
    assert.equal(isValidCpf("abc"), false);
  });

  it("aceita CPF cujo verificador calculado dá resto 10 (vira 0)", () => {
    // 000.000.001-91: a soma do primeiro dígito dá resto 10, que vale 0
    assert.equal(isValidCpf("00000000191"), true);
  });

  it("normaliza para 11 dígitos ou null", () => {
    assert.equal(normalizeCpf("529.982.247-25"), "52998224725");
    assert.equal(normalizeCpf("529.982.247-26"), null);
  });

  it("ignora dígitos não ASCII (ex.: árabe-índicos)", () => {
    assert.equal(isValidCpf("٥٢٩٩٨٢٢٤٧٢٥"), false);
  });

  it("formata, mascara progressivamente e oculta", () => {
    assert.equal(formatCpf("52998224725"), "529.982.247-25");
    assert.equal(formatCpf("123"), "123");
    assert.equal(maskCpfInput("5"), "5");
    assert.equal(maskCpfInput("5299"), "529.9");
    assert.equal(maskCpfInput("5299822"), "529.982.2");
    assert.equal(maskCpfInput("529982247"), "529.982.247");
    assert.equal(maskCpfInput("5299822472"), "529.982.247-2");
    assert.equal(maskCpfInput("52998224725999"), "529.982.247-25");
    assert.equal(obscureCpf("529.982.247-25"), "***.982.247-**");
    assert.equal(obscureCpf("123"), null);
  });
});
