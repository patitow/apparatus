/**
 * CNPJ numérico (14 dígitos) e alfanumérico (IN RFB 2229/2024, a partir de julho/2026).
 *
 * Formato novo: 12 caracteres [0-9A-Z] (raiz + ordem) e 2 dígitos verificadores numéricos.
 * O cálculo é o mesmo módulo 11 de sempre, com o valor de cada caractere igual ao código ASCII
 * menos 48 (`0`-`9` valem 0-9, `A` vale 17, `Z` vale 42). Por isso o CNPJ numérico antigo
 * continua válido pelo mesmo algoritmo.
 */

const WEIGHT_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const WEIGHT_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

/** Remove `.`, `/`, `-` e espaços e põe em maiúsculas. Não valida. */
export function cleanCnpj(value: string): string {
  return value.replace(/[.\-/\s]/g, "").toUpperCase();
}

function digit(chars: string, weights: number[]): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += (chars.charCodeAt(i) - 48) * (weights[i] as number);
  }
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** CNPJ válido (numérico ou alfanumérico). Rejeita todos os caracteres iguais. */
export function isValidCnpj(value: string): boolean {
  const cnpj = cleanCnpj(value);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj)) return false;
  if (/^(.)\1{13}$/.test(cnpj)) return false;
  const d1 = digit(cnpj, WEIGHT_1);
  if (d1 !== Number(cnpj[12])) return false;
  // o segundo dígito é calculado sobre os 12 caracteres mais o primeiro dígito
  const d2 = digit(cnpj.slice(0, 12) + String(d1), WEIGHT_2);
  return d2 === Number(cnpj[13]);
}

/** CNPJ limpo (14 caracteres, maiúsculas) ou `null` se inválido. */
export function normalizeCnpj(value: string): string | null {
  const cnpj = cleanCnpj(value);
  return isValidCnpj(cnpj) ? cnpj : null;
}

/** Máscara progressiva para campo de digitação: `12.ABC.345/01DE-35`. */
export function maskCnpjInput(value: string): string {
  const c = cleanCnpj(value)
    .replace(/[^0-9A-Z]/g, "")
    .slice(0, 14);
  if (c.length <= 2) return c;
  if (c.length <= 5) return `${c.slice(0, 2)}.${c.slice(2)}`;
  if (c.length <= 8) return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5)}`;
  if (c.length <= 12) return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8)}`;
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}

/** Formata um CNPJ de 14 caracteres. Devolve a entrada como veio se não tiver 14. */
export function formatCnpj(value: string): string {
  const c = cleanCnpj(value);
  return c.length === 14 ? maskCnpjInput(c) : value;
}

/** Oculta o CNPJ para exibição ou log: mantém só a ordem e o final (ex.: "0001-81"). */
export function obscureCnpj(value: string): string | null {
  const c = cleanCnpj(value);
  if (c.length !== 14) return null;
  return `**.***.***/${c.slice(8, 12)}-${c.slice(12)}`;
}
