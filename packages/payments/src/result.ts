/** Resultado explícito, sem exceção: `{ ok: true, value }` ou `{ ok: false, error }`. */
export type Result<T, E = Error> = { readonly ok: true; readonly value: T } | Failure<E>;

export type Failure<E> = { readonly ok: false; readonly error: E };

export function ok<T>(value: T): { readonly ok: true; readonly value: T } {
  return { ok: true, value };
}

export function err<E>(error: E): Failure<E> {
  return { ok: false, error };
}
