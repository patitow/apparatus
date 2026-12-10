import { onlyDigits } from "./digits.ts";

export type BrPhone = {
  /** `+5581999998888` */
  e164: string;
  /** DDD com 2 dígitos. */
  ddd: string;
  /** Número do assinante, sem DDD (8 dígitos fixo, 9 celular). */
  number: string;
  mobile: boolean;
};

/** DDDs em uso no Brasil (Anatel). */
const VALID_DDD = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43,
  44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77,
  79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

/**
 * Normaliza um telefone brasileiro para E.164.
 *
 * Aceita: com ou sem `+55`/`55`, zero de tronco (`081 ...`), pontuação e espaços.
 * Celular antigo sem o nono dígito (`(81) 9999-8888`, com 8 dígitos começando em 6 a 9) recebe o 9.
 * Devolve `null` se o DDD não existe, o tamanho não bate ou o número não é de assinante válido.
 */
export function normalizeBrPhone(value: string): BrPhone | null {
  const raw = value.trim();
  const hasPlus = raw.startsWith("+");
  let d = onlyDigits(raw);

  if (hasPlus) {
    if (!d.startsWith("55")) return null; // outro país
    d = d.slice(2);
  } else if (d.length >= 12 && d.startsWith("55")) {
    d = d.slice(2);
  }
  d = d.replace(/^0+/, ""); // zero de tronco

  if (d.length !== 10 && d.length !== 11) return null;
  const ddd = d.slice(0, 2);
  if (!VALID_DDD.has(Number(ddd))) return null;

  let number = d.slice(2);
  if (number.length === 8) {
    const first = number[0] as string;
    if (first >= "6")
      number = `9${number}`; // celular sem o nono dígito
    else if (first === "1" || first === "0") return null;
  } else if (number[0] !== "9") {
    return null;
  }

  const mobile = number.length === 9;
  return { e164: `+55${ddd}${number}`, ddd, number, mobile };
}

/** `(81) 99999-8888` ou `(81) 3333-4444`. Devolve a entrada se não for um telefone BR válido. */
export function formatBrPhone(value: string): string {
  const p = normalizeBrPhone(value);
  if (!p) return value;
  const cut = p.number.length - 4;
  return `(${p.ddd}) ${p.number.slice(0, cut)}-${p.number.slice(cut)}`;
}

/** Oculta o telefone para exibição ou log: `(81) *****-8888`. `null` se inválido. */
export function obscureBrPhone(value: string): string | null {
  const p = normalizeBrPhone(value);
  if (!p) return null;
  return `(${p.ddd}) ${"*".repeat(p.number.length - 4)}-${p.number.slice(-4)}`;
}
