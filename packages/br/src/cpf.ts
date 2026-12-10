import { onlyDigits } from "./digits.ts";

function checkDigit(cpf: string, length: number): number {
  let sum = 0;
  for (let i = 0; i < length; i++) sum += Number(cpf[i]) * (length + 1 - i);
  const rest = (sum * 10) % 11;
  return rest === 10 ? 0 : rest;
}

/**
 * CPF válido: 11 dígitos, não todos iguais e com os dois dígitos verificadores corretos.
 * Aceita com ou sem pontuação.
 */
export function isValidCpf(value: string): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  return checkDigit(cpf, 9) === Number(cpf[9]) && checkDigit(cpf, 10) === Number(cpf[10]);
}

/** CPF só com dígitos (11) ou `null` se inválido. */
export function normalizeCpf(value: string): string | null {
  const cpf = onlyDigits(value);
  return isValidCpf(cpf) ? cpf : null;
}

/** Máscara progressiva, própria para campo de digitação: `123` -> `123`, `1234` -> `123.4`. */
export function maskCpfInput(value: string): string {
  const d = onlyDigits(value).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** Formata `00000000000` como `000.000.000-00`. Devolve a entrada como veio se não tiver 11 dígitos. */
export function formatCpf(value: string): string {
  const d = onlyDigits(value);
  return d.length === 11 ? maskCpfInput(d) : value;
}

/**
 * Oculta o CPF para exibição ou log: `123.456.789-09` -> `***.456.789-**`.
 * Devolve `null` se não tiver 11 dígitos (não valida os dígitos verificadores).
 */
export function obscureCpf(value: string): string | null {
  const d = onlyDigits(value);
  if (d.length !== 11) return null;
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}
