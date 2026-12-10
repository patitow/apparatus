/**
 * Data civil (ano-mês-dia, sem hora): a data que está no calendário de uma cidade, não um instante.
 * Representada como string `yyyy-mm-dd`. Evita o bug clássico de `new Date().toISOString().slice(0, 10)`,
 * que devolve a data em UTC: em Recife (UTC-3) a partir das 21h já é "amanhã" em UTC.
 */

/** Fuso padrão do Apparatus. Sem horário de verão desde 2019. */
export const RECIFE_TZ = "America/Recife";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Data civil (`yyyy-mm-dd`) do instante `now` no fuso `timeZone`. */
export function civilDate(now: Date = new Date(), timeZone: string = RECIFE_TZ): string {
  if (Number.isNaN(now.getTime())) throw new RangeError("data inválida");
  const parts = formatterFor(timeZone).formatToParts(now);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

/** Hoje em Recife (`yyyy-mm-dd`). Aceita `now` para teste. */
export function todayInRecife(now: Date = new Date()): string {
  return civilDate(now, RECIFE_TZ);
}

/** `true` se for uma data real do calendário no formato `yyyy-mm-dd` (rejeita 2026-02-30). */
export function isCivilDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function toUtcMs(value: string): number {
  if (!isCivilDate(value)) throw new RangeError(`data civil inválida: "${value}"`);
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** Diferença em dias inteiros: `diffInDays("2026-03-10", "2026-03-09")` = 1 (a - b). */
export function diffInDays(a: string, b: string): number {
  return Math.round((toUtcMs(a) - toUtcMs(b)) / 86_400_000);
}

/** Soma dias (pode ser negativo) a uma data civil. */
export function addDays(value: string, days: number): string {
  if (!Number.isSafeInteger(days)) throw new RangeError("days precisa ser inteiro");
  return new Date(toUtcMs(value) + days * 86_400_000).toISOString().slice(0, 10);
}

/** `2026-03-09` -> `09/03/2026`. */
export function formatDateBR(value: string): string {
  toUtcMs(value);
  const [y, m, d] = value.split("-") as [string, string, string];
  return `${d}/${m}/${y}`;
}

/** `09/03/2026` -> `2026-03-09`, ou `null` se não for data real. */
export function parseDateBR(value: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return isCivilDate(iso) ? iso : null;
}
