import type {
  Clock,
  IdempotencyReservation,
  IdempotencyStore,
  JobLock,
  Logger,
  StoredResponse,
  StoredWebhookEvent,
  WebhookEventStore,
} from "./ports.ts";

/**
 * Implementações em memória das portas, para testes e protótipos. Não use em produção: somem ao
 * reiniciar e não são compartilhadas entre processos. Cada operação roda sem `await` no meio,
 * então é atômica dentro de um processo Node.
 */

function copyEvent(e: StoredWebhookEvent): StoredWebhookEvent {
  return {
    ...e,
    receivedAt: new Date(e.receivedAt),
    nextAttemptAt: new Date(e.nextAttemptAt),
    lockedUntil: e.lockedUntil ? new Date(e.lockedUntil) : null,
    processedAt: e.processedAt ? new Date(e.processedAt) : null,
  };
}

function receivedBefore(a: StoredWebhookEvent, b: StoredWebhookEvent): boolean {
  const ta = a.receivedAt.getTime();
  const tb = b.receivedAt.getTime();
  return ta < tb || (ta === tb && a.id < b.id);
}

export class InMemoryWebhookEventStore implements WebhookEventStore {
  readonly #rows = new Map<string, StoredWebhookEvent>();

  /** Todas as linhas (cópias), para inspeção em teste. */
  all(): StoredWebhookEvent[] {
    return [...this.#rows.values()].map(copyEvent);
  }

  async insertIfAbsent(event: Parameters<WebhookEventStore["insertIfAbsent"]>[0]) {
    const existing = this.#rows.get(event.id);
    if (existing) return { inserted: false, event: copyEvent(existing) };
    const row: StoredWebhookEvent = {
      ...event,
      receivedAt: new Date(event.receivedAt),
      status: "pending",
      attempts: 0,
      nextAttemptAt: new Date(event.receivedAt),
      lockedUntil: null,
      lockToken: null,
      lastError: null,
      processedAt: null,
    };
    this.#rows.set(event.id, row);
    return { inserted: true, event: copyEvent(row) };
  }

  async get(id: string) {
    const row = this.#rows.get(id);
    return row ? copyEvent(row) : null;
  }

  async claim(id: string, options: Parameters<WebhookEventStore["claim"]>[1]) {
    const row = this.#rows.get(id);
    if (row?.status !== "pending") return null;
    const now = options.now.getTime();
    if (row.lockedUntil && row.lockedUntil.getTime() > now) return null;
    if (!options.ignoreBackoff && row.nextAttemptAt.getTime() > now) return null;
    if (row.orderKey !== null) {
      for (const other of this.#rows.values()) {
        if (
          other !== row &&
          other.orderKey === row.orderKey &&
          other.status === "pending" &&
          receivedBefore(other, row)
        ) {
          return null;
        }
      }
    }
    row.lockedUntil = new Date(options.lockUntil);
    row.lockToken = options.lockToken;
    return copyEvent(row);
  }

  async markProcessed(id: string, lockToken: string, processedAt: Date) {
    const row = this.#rows.get(id);
    if (row?.status !== "pending" || row.lockToken !== lockToken) return false;
    row.status = "processed";
    row.processedAt = new Date(processedAt);
    row.lockedUntil = null;
    row.lockToken = null;
    row.lastError = null;
    return true;
  }

  async markFailed(id: string, update: Parameters<WebhookEventStore["markFailed"]>[1]) {
    const row = this.#rows.get(id);
    if (row?.status !== "pending" || row.lockToken !== update.lockToken) return false;
    row.status = update.dead ? "dead" : "pending";
    row.attempts = update.attempts;
    row.lastError = update.lastError;
    row.nextAttemptAt = new Date(update.nextAttemptAt);
    row.lockedUntil = null;
    row.lockToken = null;
    return true;
  }

  async listDue(now: Date, limit: number) {
    return [...this.#rows.values()]
      .filter((r) => r.status === "pending" && r.nextAttemptAt.getTime() <= now.getTime())
      .sort((a, b) => (receivedBefore(a, b) ? -1 : receivedBefore(b, a) ? 1 : 0))
      .slice(0, limit)
      .map((r) => r.id);
  }

  async reset(id: string, now: Date, includeProcessed: boolean) {
    const row = this.#rows.get(id);
    if (!row) return false;
    if (row.status !== "dead" && !(includeProcessed && row.status === "processed")) return false;
    row.status = "pending";
    row.attempts = 0;
    row.nextAttemptAt = new Date(now);
    row.lockedUntil = null;
    row.lockToken = null;
    row.processedAt = null;
    return true;
  }

  async purgeProcessed(before: Date) {
    let count = 0;
    for (const [id, row] of this.#rows) {
      if (row.status === "processed" && row.processedAt && row.processedAt < before) {
        this.#rows.delete(id);
        count++;
      }
    }
    return count;
  }
}

type IdemRow = {
  state: "in_progress" | "completed";
  token: string;
  fingerprint: string;
  leaseUntil: Date;
  expiresAt: Date | null;
  response: StoredResponse | null;
};

export class InMemoryIdempotencyStore implements IdempotencyStore {
  readonly #rows = new Map<string, IdemRow>();

  async reserve(
    key: string,
    options: Parameters<IdempotencyStore["reserve"]>[1],
  ): Promise<IdempotencyReservation> {
    const now = options.now.getTime();
    const row = this.#rows.get(key);
    const take = () => {
      this.#rows.set(key, {
        state: "in_progress",
        token: options.token,
        fingerprint: options.fingerprint,
        leaseUntil: new Date(options.leaseUntil),
        expiresAt: null,
        response: null,
      });
      return { kind: "reserved", token: options.token } as const;
    };
    if (!row) return take();
    if (row.state === "completed") {
      if (row.expiresAt && row.expiresAt.getTime() <= now) return take();
      if (row.fingerprint !== options.fingerprint) return { kind: "mismatch" };
      return { kind: "replay", response: structuredClone(row.response as StoredResponse) };
    }
    if (row.leaseUntil.getTime() <= now) return take();
    if (row.fingerprint !== options.fingerprint) return { kind: "mismatch" };
    return { kind: "busy" };
  }

  async complete(key: string, token: string, response: StoredResponse, expiresAt: Date) {
    const row = this.#rows.get(key);
    if (row?.state !== "in_progress" || row.token !== token) return false;
    row.state = "completed";
    row.response = structuredClone(response);
    row.expiresAt = new Date(expiresAt);
    return true;
  }

  async release(key: string, token: string) {
    const row = this.#rows.get(key);
    if (row && row.state === "in_progress" && row.token === token) this.#rows.delete(key);
  }
}

/** Trava em memória (um processo). Em produção use `pg_try_advisory_lock` ou equivalente. */
export class InMemoryJobLock implements JobLock {
  readonly #held = new Set<string>();

  async tryRun<T>(name: string, fn: () => Promise<T>) {
    if (this.#held.has(name)) return { ran: false } as const;
    this.#held.add(name);
    try {
      return { ran: true, value: await fn() } as const;
    } finally {
      this.#held.delete(name);
    }
  }
}

/** Relógio manual para testes: `advance(ms)` anda o tempo. */
export class ManualClock implements Clock {
  #now: number;

  constructor(start: Date | string = "2026-01-01T12:00:00.000Z") {
    this.#now = new Date(start).getTime();
  }

  now(): Date {
    return new Date(this.#now);
  }

  advance(ms: number): void {
    this.#now += ms;
  }

  set(date: Date | string): void {
    this.#now = new Date(date).getTime();
  }
}

export type LogEntry = {
  level: "debug" | "info" | "warn" | "error";
  fields: Record<string, unknown>;
  message: string;
};

/** Logger que guarda as entradas, para conferir em teste o que foi (e o que não foi) logado. */
export class MemoryLogger implements Logger {
  readonly entries: LogEntry[] = [];

  debug(fields: Record<string, unknown>, message: string) {
    this.entries.push({ level: "debug", fields, message });
  }
  info(fields: Record<string, unknown>, message: string) {
    this.entries.push({ level: "info", fields, message });
  }
  warn(fields: Record<string, unknown>, message: string) {
    this.entries.push({ level: "warn", fields, message });
  }
  error(fields: Record<string, unknown>, message: string) {
    this.entries.push({ level: "error", fields, message });
  }
}
