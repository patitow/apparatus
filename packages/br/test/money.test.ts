import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatBRL, Money, parseBRL } from "../src/index.ts";

const cents = (list: Money[]) => list.map((m) => m.toNumber());

describe("Money: construção e conversão", () => {
  it("fromCents exige inteiro seguro", () => {
    assert.equal(Money.fromCents(14700).toNumber(), 14700);
    assert.equal(Money.fromCents(10n).toNumber(), 10);
    assert.throws(() => Money.fromCents(1.5), RangeError);
    assert.throws(() => Money.fromCents(Number.NaN), RangeError);
    assert.throws(() => Money.fromCents(2 ** 53), RangeError);
  });

  it("string decimal de gateway: de e para", () => {
    assert.equal(Money.fromDecimalString("147.00").toNumber(), 14700);
    assert.equal(Money.fromDecimalString("0.5").toNumber(), 50);
    assert.equal(Money.fromDecimalString("10").toNumber(), 1000);
    assert.equal(Money.fromDecimalString("-1.05").toNumber(), -105);
    assert.equal(Money.fromDecimalString("1.500").toNumber(), 150, "zeros à direita são aceitos");
    assert.throws(() => Money.fromDecimalString("1.005"), RangeError);
    assert.throws(() => Money.fromDecimalString("1,50"), RangeError);
    assert.throws(() => Money.fromDecimalString("1e3"), RangeError);
    assert.throws(() => Money.fromDecimalString(""), RangeError);
    assert.equal(Money.fromCents(14700).toDecimalString(), "147.00");
    assert.equal(Money.fromCents(5).toDecimalString(), "0.05");
    assert.equal(Money.fromCents(-5).toDecimalString(), "-0.05");
    assert.equal(Money.zero().toDecimalString(), "0.00");
  });

  it("number de gateway (Asaas, reais com decimal): sem erro de float", () => {
    assert.equal(Money.fromGatewayNumber(24.9).toNumber(), 2490);
    assert.equal(Money.fromGatewayNumber(19.99).toNumber(), 1999);
    assert.equal(Money.fromGatewayNumber(0.1 + 0.2).toNumber(), 30);
    assert.equal(Money.fromGatewayNumber(1.15).toNumber(), 115);
    assert.equal(Money.fromGatewayNumber(-3.2).toNumber(), -320);
    assert.throws(() => Money.fromGatewayNumber(1.005), RangeError);
    assert.throws(() => Money.fromGatewayNumber(Number.POSITIVE_INFINITY), RangeError);
    assert.equal(Money.fromCents(2490).toGatewayNumber(), 24.9);
    assert.equal(Money.fromCents(1999).toGatewayNumber(), 19.99);
  });

  it("ida e volta sem perda para 100 mil valores", () => {
    for (let c = -50_000; c < 50_000; c += 7) {
      const m = Money.fromCents(c);
      assert.equal(Money.fromDecimalString(m.toDecimalString()).toNumber(), c);
      assert.equal(Money.fromGatewayNumber(m.toGatewayNumber()).toNumber(), c);
    }
  });

  it("toNumber lança acima de 2^53; bigint continua exato", () => {
    const big = Money.fromCents(2n ** 60n);
    assert.throws(() => big.toNumber(), RangeError);
    assert.equal(big.toBigInt(), 2n ** 60n);
    assert.equal(big.add(Money.fromCents(1)).toBigInt(), 2n ** 60n + 1n);
  });

  it("JSON serializa como centavos", () => {
    assert.equal(JSON.stringify({ total: Money.fromCents(150) }), '{"total":150}');
  });
});

describe("Money: formatar e ler pt-BR", () => {
  it("formata", () => {
    assert.equal(Money.fromCents(0).format(), "R$ 0,00");
    assert.equal(Money.fromCents(5).format(), "R$ 0,05");
    assert.equal(Money.fromCents(14700).format(), "R$ 147,00");
    assert.equal(Money.fromCents(123456789).format(), "R$ 1.234.567,89");
    assert.equal(Money.fromCents(-100).format(), "-R$ 1,00");
    assert.equal(Money.fromCents(123456).format({ symbol: false }), "1.234,56");
    assert.equal(formatBRL(99999), "R$ 999,99");
    assert.equal(`${Money.fromCents(100)}`, "R$ 1,00");
  });

  it("lê", () => {
    assert.equal(Money.parseBRL("R$ 1.234,56")?.toNumber(), 123456);
    assert.equal(Money.parseBRL("R$ 1.234,56")?.toNumber(), 123456);
    assert.equal(Money.parseBRL("1234,56")?.toNumber(), 123456);
    assert.equal(Money.parseBRL("10,5")?.toNumber(), 1050);
    assert.equal(Money.parseBRL("10")?.toNumber(), 1000);
    assert.equal(Money.parseBRL("1.234")?.toNumber(), 123400, "sem vírgula = reais inteiros");
    assert.equal(Money.parseBRL("-R$ 5,00")?.toNumber(), -500);
    assert.equal(Money.parseBRL("R$ -5,00")?.toNumber(), -500);
    assert.equal(parseBRL("R$ 0,99"), 99);
    for (const bad of [
      "",
      "R$",
      "abc",
      "1,234",
      "1.23",
      "1,5,0",
      "--1",
      "-R$ -1",
      "1.2345,00",
      "12,345",
    ]) {
      assert.equal(Money.parseBRL(bad), null, bad);
      assert.equal(parseBRL(bad), null, bad);
    }
  });

  it("ida e volta formatar -> ler", () => {
    for (const c of [0, 1, 99, 100, 123456, 100000000, -4250]) {
      assert.equal(Money.parseBRL(Money.fromCents(c).format())?.toNumber(), c);
    }
  });
});

describe("Money: aritmética", () => {
  it("soma, subtração, multiplicação, comparação", () => {
    const a = Money.fromCents(1000);
    const b = Money.fromCents(250);
    assert.equal(a.add(b).toNumber(), 1250);
    assert.equal(b.subtract(a).toNumber(), -750);
    assert.equal(a.multiply(3).toNumber(), 3000);
    assert.equal(b.negate().abs().toNumber(), 250);
    assert.equal(Money.sum([a, b, b]).toNumber(), 1500);
    assert.equal(Money.sum([]).isZero(), true);
    assert.equal(a.compare(b), 1);
    assert.equal(b.compare(a), -1);
    assert.equal(a.compare(Money.fromCents(1000)), 0);
    assert.equal(a.equals(Money.fromCents(1000)), true);
    assert.equal(b.subtract(a).isNegative(), true);
    assert.throws(() => a.multiply(1.5), RangeError);
  });

  it("soma não sofre erro de float (0,10 + 0,20)", () => {
    assert.equal(Money.fromCents(10).add(Money.fromCents(20)).toNumber(), 30);
  });

  it("applyBps arredonda meio para longe do zero", () => {
    assert.equal(Money.fromCents(10000).applyBps(250).toNumber(), 250); // 2,5% de R$ 100,00
    assert.equal(Money.fromCents(199).applyBps(250).toNumber(), 5); // 4,975 -> 5
    assert.equal(Money.fromCents(10).applyBps(500).toNumber(), 1); // 0,5 -> 1
    assert.equal(Money.fromCents(-10).applyBps(500).toNumber(), -1);
    assert.equal(Money.fromCents(10).applyBps(499).toNumber(), 0);
  });
});

describe("Money: alocação sem perder centavo", () => {
  it("R$ 10,00 dividido por 3", () => {
    assert.deepEqual(cents(Money.fromCents(1000).split(3)), [334, 333, 333]);
  });

  it("R$ 0,01 dividido por 3 não cria centavo", () => {
    assert.deepEqual(cents(Money.fromCents(1).split(3)), [1, 0, 0]);
  });

  it("R$ 1,00 dividido por 3 e por 7", () => {
    assert.deepEqual(cents(Money.fromCents(100).split(3)), [34, 33, 33]);
    assert.deepEqual(cents(Money.fromCents(100).split(7)), [15, 15, 14, 14, 14, 14, 14]);
  });

  it("proporcional por pesos (70/30, 1/1/1/0)", () => {
    assert.deepEqual(cents(Money.fromCents(1001).allocate([70, 30])), [701, 300]);
    assert.deepEqual(cents(Money.fromCents(10).allocate([1, 1, 1, 0])), [4, 3, 3, 0]);
  });

  it("maior resto recebe a sobra", () => {
    // 100 * [1,2] / 3 -> 33,33 e 66,67: sobra vai para quem tem o maior resto (índice 1)
    assert.deepEqual(cents(Money.fromCents(100).allocate([1, 2])), [33, 67]);
  });

  it("peso zero nunca recebe sobra", () => {
    assert.deepEqual(cents(Money.fromCents(1).allocate([0, 1, 0])), [0, 1, 0]);
  });

  it("total negativo reparte com o mesmo critério", () => {
    assert.deepEqual(cents(Money.fromCents(-1000).split(3)), [-334, -333, -333]);
  });

  it("total zero", () => {
    assert.deepEqual(cents(Money.zero().split(4)), [0, 0, 0, 0]);
  });

  it("invariante: a soma das partes é sempre o total (varredura)", () => {
    for (let total = -300; total <= 3000; total += 13) {
      for (const weights of [
        [1],
        [1, 1],
        [1, 1, 1],
        [3, 7, 11],
        [5, 0, 5],
        [1, 2, 3, 4, 5, 6, 7],
      ]) {
        const parts = Money.fromCents(total).allocate(weights);
        assert.equal(Money.sum(parts).toNumber(), total, `${total} / ${weights}`);
      }
    }
    for (let n = 1; n <= 40; n++) {
      assert.equal(Money.sum(Money.fromCents(99999).split(n)).toNumber(), 99999);
    }
  });

  it("funciona com valores acima de 2^53 (bigint)", () => {
    const total = Money.fromCents(2n ** 62n + 1n);
    assert.equal(Money.sum(total.split(3)).toBigInt(), 2n ** 62n + 1n);
  });

  it("valida argumentos", () => {
    assert.throws(() => Money.fromCents(1).allocate([]), RangeError);
    assert.throws(() => Money.fromCents(1).allocate([0, 0]), RangeError);
    assert.throws(() => Money.fromCents(1).allocate([1, -1]), RangeError);
    assert.throws(() => Money.fromCents(1).allocate([1.5]), RangeError);
    assert.throws(() => Money.fromCents(1).split(0), RangeError);
    assert.throws(() => Money.fromCents(1).split(2.5), RangeError);
  });
});
