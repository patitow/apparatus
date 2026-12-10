/** Mantém só os dígitos 0-9 (ASCII). */
export function onlyDigits(value: string): string {
  return value.replace(/[^0-9]/g, "");
}
