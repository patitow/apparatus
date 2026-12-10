import { type Clock, type IdempotencyStore, type StoredResponse, systemClock } from "./ports.ts";

export const DEFAULT_IDEMPOTENCY_LEASE_MS = 60_000;
export const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60_000;
const MAX_KEY_LENGTH = 255;

/** Valida o valor do cabeçalho `Idempotency-Key` (1 a 255 caracteres visíveis). */
export function isValidIdempotencyKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_KEY_LENGTH &&
    /^[\x21-\x7e]+$/.test(value.trim())
  );
}

/** SHA-256 em hex via Web Crypto (Node 22+, sem `node:crypto`). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Chave com escopo: a mesma `Idempotency-Key` de outro usuário, método ou rota não reaproveita
 * resposta. Devolve um hash (não guarda o token de sessão nem a chave crua no banco).
 */
export async function scopeIdempotencyKey(parts: {
  /** Quem chama (id do usuário ou da conta). `null` para anônimo. */
  principal: string | null;
  method: string;
  path: string;
  key: string;
}): Promise<string> {
  return sha256Hex(
    JSON.stringify([
      parts.principal ?? "",
      parts.method.toUpperCase(),
      parts.path,
      parts.key.trim(),
    ]),
  );
}

export type IdempotentOutcome =
  | { kind: "executed"; response: StoredResponse }
  | { kind: "replay"; response: StoredResponse }
  | { kind: "busy" }
  | { kind: "mismatch" };

/**
 * Executa `run` no máximo uma vez por chave. A chave é reservada ANTES de executar, então duas
 * requisições simultâneas com a mesma chave não executam as duas: a segunda recebe `busy`
 * (responda 409 com `Retry-After`) ou, depois, `replay` (responda a resposta guardada).
 * Resposta 5xx ou exceção soltam a reserva: o cliente pode repetir.
 */
export async function runIdempotent(options: {
  store: IdempotencyStore;
  key: string;
  fingerprint: string;
  run: () => Promise<StoredResponse>;
  clock?: Clock;
  leaseMs?: number;
  ttlMs?: number;
  newToken?: () => string;
}): Promise<IdempotentOutcome> {
  const clock = options.clock ?? systemClock;
  const now = clock.now();
  const token = (options.newToken ?? (() => globalThis.crypto.randomUUID()))();
  const reservation = await options.store.reserve(options.key, {
    now,
    token,
    fingerprint: options.fingerprint,
    leaseUntil: new Date(now.getTime() + (options.leaseMs ?? DEFAULT_IDEMPOTENCY_LEASE_MS)),
  });
  if (reservation.kind !== "reserved") return reservation;

  let response: StoredResponse;
  try {
    response = await options.run();
  } catch (error) {
    await options.store.release(options.key, token);
    throw error;
  }
  if (response.status >= 500) {
    await options.store.release(options.key, token);
    return { kind: "executed", response };
  }
  const expiresAt = new Date(clock.now().getTime() + (options.ttlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS));
  await options.store.complete(options.key, token, response, expiresAt);
  return { kind: "executed", response };
}
