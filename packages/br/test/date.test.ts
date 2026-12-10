import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDays,
  civilDate,
  diffInDays,
  formatDateBR,
  isCivilDate,
  parseDateBR,
  todayInRecife,
} from "../src/index.ts";

describe("data civil de Recife", () => {
  it("às 23h30 em Recife ainda é o mesmo dia (UTC já virou)", () => {
    const instant = new Date("2026-03-10T02:30:00Z"); // 23h30 do dia 09 em Recife (UTC-3)
    assert.equal(instant.toISOString().slice(0, 10), "2026-03-10", "o bug: UTC diz dia 10");
    assert.equal(todayInRecife(instant), "2026-03-09");
  });

  it("meia-noite em Recife vira o dia exatamente às 03:00 UTC", () => {
    assert.equal(todayInRecife(new Date("2026-03-10T02:59:59.999Z")), "2026-03-09");
    assert.equal(todayInRecife(new Date("2026-03-10T03:00:00.000Z")), "2026-03-10");
  });

  it("virada de mês e de ano", () => {
    assert.equal(todayInRecife(new Date("2026-01-01T02:00:00Z")), "2025-12-31");
    assert.equal(todayInRecife(new Date("2026-03-01T02:00:00Z")), "2026-02-28");
    assert.equal(todayInRecife(new Date("2028-03-01T02:00:00Z")), "2028-02-29", "ano bissexto");
  });

  it("independe do fuso da máquina (processo em UTC ou outro)", () => {
    const original = process.env.TZ;
    try {
      for (const tz of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
        process.env.TZ = tz;
        assert.equal(todayInRecife(new Date("2026-06-15T01:00:00Z")), "2026-06-14", tz);
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it("fuso configurável", () => {
    const instant = new Date("2026-03-10T02:30:00Z");
    assert.equal(civilDate(instant, "UTC"), "2026-03-10");
    assert.equal(civilDate(instant, "Asia/Tokyo"), "2026-03-10");
    assert.equal(civilDate(instant, "America/Sao_Paulo"), "2026-03-09");
  });

  it("data inválida lança", () => {
    assert.throws(() => todayInRecife(new Date("nope")), RangeError);
  });
});

describe("aritmética de datas civis", () => {
  it("diffInDays", () => {
    assert.equal(diffInDays("2026-03-10", "2026-03-09"), 1);
    assert.equal(diffInDays("2026-03-09", "2026-03-10"), -1);
    assert.equal(diffInDays("2026-03-10", "2026-03-10"), 0);
    assert.equal(diffInDays("2026-12-31", "2026-01-01"), 364);
    assert.equal(diffInDays("2028-03-01", "2028-02-28"), 2, "bissexto");
    assert.equal(diffInDays("2026-03-08", "2026-03-07"), 1, "sem efeito de horário de verão");
  });

  it("addDays", () => {
    assert.equal(addDays("2026-02-28", 1), "2026-03-01");
    assert.equal(addDays("2026-03-01", -1), "2026-02-28");
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(addDays("2026-05-05", 0), "2026-05-05");
    assert.throws(() => addDays("2026-05-05", 0.5), RangeError);
  });

  it("atraso de cobrança: dias entre hoje em Recife e o vencimento", () => {
    const now = new Date("2026-03-10T02:30:00Z"); // ainda dia 09 em Recife
    assert.equal(diffInDays(todayInRecife(now), "2026-03-09"), 0);
  });

  it("isCivilDate rejeita datas impossíveis", () => {
    assert.equal(isCivilDate("2026-02-28"), true);
    assert.equal(isCivilDate("2028-02-29"), true);
    assert.equal(isCivilDate("2026-02-29"), false);
    assert.equal(isCivilDate("2026-02-30"), false);
    assert.equal(isCivilDate("2026-13-01"), false);
    assert.equal(isCivilDate("2026-00-10"), false);
    assert.equal(isCivilDate("2026-3-9"), false);
    assert.equal(isCivilDate("09/03/2026"), false);
    assert.throws(() => diffInDays("2026-02-30", "2026-01-01"), RangeError);
  });

  it("formata e lê dd/mm/aaaa", () => {
    assert.equal(formatDateBR("2026-03-09"), "09/03/2026");
    assert.equal(parseDateBR("09/03/2026"), "2026-03-09");
    assert.equal(parseDateBR(" 29/02/2028 "), "2028-02-29");
    assert.equal(parseDateBR("29/02/2026"), null);
    assert.equal(parseDateBR("2026-03-09"), null);
    assert.equal(parseDateBR("9/3/2026"), null);
    assert.throws(() => formatDateBR("lixo"), RangeError);
  });
});
