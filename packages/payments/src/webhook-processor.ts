import type { PaymentEvent } from "./events.ts";
import {
  type Clock,
  type JobLock,
  type Logger,
  type StoredWebhookEvent,
  silentLogger,
  systemClock,
  type WebhookEventStatus,
  type WebhookEventStore,
} from "./ports.ts";
import { err, ok, type Result } from "./result.ts";

export const DEFAULT_MAX_ATTEMPTS = 10;
export const DEFAULT_BACKOFF_BASE_MS = 60_000;
export const DEFAULT_BACKOFF_MAX_MS = 60 * 60_000;
export const DEFAULT_LOCK_MS = 5 * 60_000;
export const DEFAULT_RETENTION_MS = 30 * 24 * 60 * 60_000;
const MAX_EVENT_ID_LENGTH = 200;

/** Espera antes da próxima tentativa: base, 2x, 4x... limitado a `maxMs`. */
export function webhookBackoffMs(
  attempts: number,
  baseMs: number = DEFAULT_BACKOFF_BASE_MS,
  maxMs: number = DEFAULT_BACKOFF_MAX_MS,
): number {
  const n = Math.max(1, Math.floor(attempts));
  // Limita o expoente para não estourar com tentativas absurdas.
  return Math.min(baseMs * 2 ** Math.min(n - 1, 30), maxMs);
}

/**
 * Mensagem de erro curta para gravar no banco ou no log: sem e-mail e sem sequência longa de
 * dígitos (CPF, cartão, telefone). Nunca grave `err.stack` nem o payload.
 */
export function safeErrorMessage(error: unknown, maxLength = 200): string {
  const name = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error ? error.message : String(error);
  return `${name}: ${message}`
    .replace(/[^\s@]+@[^\s@]+/g, "[email]")
    .replace(/\d[\d.\-/\s]{4,}\d/g, "[num]")
    .replace(/\s+/g, " ")
    .slice(0, maxLength);
}

export type WebhookHandlerContext = {
  event: StoredWebhookEvent;
  /** 1 na primeira tentativa. */
  attempt: number;
  logger: Logger;
};

/**
 * Aplica um evento. Precisa ser idempotente (use `nextPaymentState`): se a trava vencer no meio,
 * outro worker pode rodar o mesmo evento. Lançar = falha transitória (nova tentativa com backoff).
 */
export type WebhookHandler<P> = (payload: P, context: WebhookHandlerContext) => Promise<void>;

export type WebhookProcessorConfig<P> = {
  store: WebhookEventStore;
  /** Handler por tipo de evento. Tipo sem handler é marcado `processed` e registrado em debug. */
  handlers: Partial<Record<string, WebhookHandler<P>>>;
  clock?: Clock;
  logger?: Logger;
  /** Trava entre processos para `processDue` (um worker por vez no lote). Opcional. */
  lock?: JobLock;
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /** Duração da trava de processamento de um evento. Maior que o handler mais lento. */
  lockMs?: number;
  /** Quanto tempo manter eventos `processed` antes de `purge`. */
  retentionMs?: number;
  /** Gera o token da trava. Padrão: `crypto.randomUUID()`. */
  newToken?: () => string;
};

export type ReceiveInput<P> = {
  id: string;
  provider: string;
  type: string;
  payload: P;
  orderKey?: string | null;
};

export type ReceiveResult = {
  id: string;
  /** O evento já existia (reentrega do provedor ou entrega concorrente). */
  duplicate: boolean;
  status: WebhookEventStatus;
  /**
   * Vale chamar `process` agora: evento novo, ou duplicata ainda `pending` (reentrega acelera a
   * nova tentativa, ignorando o backoff).
   */
  shouldProcess: boolean;
};

export type ReceiveError =
  | { code: "invalid_event"; message: string }
  | { code: "store_unavailable"; message: string };

/**
 * - `processed`: handler rodou e o evento foi concluído (ou não havia handler).
 * - `retry_scheduled`: handler falhou; nova tentativa depois do backoff.
 * - `dead`: esgotou as tentativas; precisa de `reprocess` manual.
 * - `skipped`: não reservado (inexistente, travado por outro, backoff, evento anterior pendente,
 *   já concluído, ou falha do store ao reservar).
 * - `lost_lock`: o handler rodou, mas a trava venceu e outro worker assumiu; nada foi gravado.
 */
export type ProcessOutcome = "processed" | "retry_scheduled" | "dead" | "skipped" | "lost_lock";

export type ProcessDueSummary = {
  ran: boolean;
  processed: number;
  retried: number;
  dead: number;
  skipped: number;
};

export type WebhookProcessor<P> = {
  /**
   * Passo 1, dentro da requisição: grava o evento (único por id). Se `ok`, responda 200 ao provedor
   * e chame `process` depois de responder. Se `error.code === "store_unavailable"`, responda 5xx para
   * o provedor reenviar.
   */
  receive(input: ReceiveInput<P>): Promise<Result<ReceiveResult, ReceiveError>>;
  /** Passo 2, fora da requisição: reserva e processa. Nunca lança. */
  process(id: string, options?: { force?: boolean }): Promise<ProcessOutcome>;
  /** Job periódico: processa os pendentes com backoff vencido, mais antigos primeiro. */
  processDue(options?: { limit?: number }): Promise<ProcessDueSummary>;
  /** Volta um evento `dead` (ou `processed`, com `includeProcessed`) para a fila e processa. */
  reprocess(
    id: string,
    options?: { includeProcessed?: boolean },
  ): Promise<ProcessOutcome | "not_found" | "not_resettable">;
  /** Apaga `processed` mais antigos que a retenção. */
  purge(): Promise<number>;
};

const INBOX_LOCK_NAME = "payments:webhook-inbox";

/**
 * Processador de webhook com persistir-primeiro: gravar (INSERT único pelo id do evento) ->
 * responder 200 -> processar. Backoff exponencial, limite de tentativas, estado `dead`,
 * reprocessamento e proteção contra entrega concorrente duplicada.
 */
export function createWebhookProcessor<P = PaymentEvent>(
  config: WebhookProcessorConfig<P>,
): WebhookProcessor<P> {
  const { store, handlers } = config;
  const clock = config.clock ?? systemClock;
  const logger = config.logger ?? silentLogger;
  const maxAttempts = positiveInt(config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS, "maxAttempts");
  const backoffBaseMs = positiveInt(
    config.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS,
    "backoffBaseMs",
  );
  const backoffMaxMs = positiveInt(config.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS, "backoffMaxMs");
  const lockMs = positiveInt(config.lockMs ?? DEFAULT_LOCK_MS, "lockMs");
  const retentionMs = positiveInt(config.retentionMs ?? DEFAULT_RETENTION_MS, "retentionMs");
  const newToken = config.newToken ?? (() => globalThis.crypto.randomUUID());

  async function receive(input: ReceiveInput<P>): Promise<Result<ReceiveResult, ReceiveError>> {
    const id = typeof input.id === "string" ? input.id.trim() : "";
    if (!id || id.length > MAX_EVENT_ID_LENGTH) {
      return err({ code: "invalid_event", message: "id do evento ausente ou grande demais" });
    }
    if (!input.type || !input.provider) {
      return err({ code: "invalid_event", message: "tipo ou provedor ausente" });
    }
    try {
      const { inserted, event } = await store.insertIfAbsent({
        id,
        provider: input.provider,
        type: input.type,
        payload: input.payload,
        orderKey: input.orderKey ?? null,
        receivedAt: clock.now(),
      });
      if (!inserted) {
        logger.info(
          { eventId: id, type: event.type, status: event.status },
          "Webhook duplicado ignorado",
        );
      }
      return ok({
        id,
        duplicate: !inserted,
        status: event.status,
        shouldProcess: event.status === "pending",
      });
    } catch (error) {
      logger.error({ eventId: id, error: safeErrorMessage(error) }, "Falha ao gravar webhook");
      return err({ code: "store_unavailable", message: "não foi possível gravar o evento" });
    }
  }

  async function process(id: string, options: { force?: boolean } = {}): Promise<ProcessOutcome> {
    const now = clock.now();
    const token = newToken();
    let event: StoredWebhookEvent | null;
    try {
      event = await store.claim(id, {
        now,
        lockUntil: new Date(now.getTime() + lockMs),
        lockToken: token,
        ignoreBackoff: options.force ?? false,
      });
    } catch (error) {
      logger.error({ eventId: id, error: safeErrorMessage(error) }, "Falha ao reservar webhook");
      return "skipped";
    }
    if (!event) return "skipped";

    const attempt = event.attempts + 1;
    const handler = handlers[event.type];
    try {
      if (handler) {
        await handler(event.payload as P, { event, attempt, logger });
      } else {
        logger.debug({ eventId: id, type: event.type }, "Webhook sem handler: marcado processado");
      }
    } catch (error) {
      return fail(event, token, attempt, error);
    }

    try {
      const done = await store.markProcessed(id, token, clock.now());
      if (!done) {
        logger.warn(
          { eventId: id, type: event.type },
          "Trava do webhook vencida antes de concluir",
        );
        return "lost_lock";
      }
      return "processed";
    } catch (error) {
      // O handler já rodou; a trava vence e outro worker repete (handler idempotente).
      logger.error({ eventId: id, error: safeErrorMessage(error) }, "Falha ao concluir webhook");
      return "lost_lock";
    }
  }

  async function fail(
    event: StoredWebhookEvent,
    token: string,
    attempts: number,
    error: unknown,
  ): Promise<ProcessOutcome> {
    const dead = attempts >= maxAttempts;
    const lastError = safeErrorMessage(error);
    try {
      const applied = await store.markFailed(event.id, {
        lockToken: token,
        attempts,
        lastError,
        nextAttemptAt: new Date(
          clock.now().getTime() + webhookBackoffMs(attempts, backoffBaseMs, backoffMaxMs),
        ),
        dead,
      });
      if (!applied) return "lost_lock";
    } catch (storeError) {
      logger.error(
        { eventId: event.id, error: safeErrorMessage(storeError) },
        "Falha ao registrar tentativa de webhook",
      );
      return "lost_lock";
    }
    if (dead) {
      logger.error(
        { eventId: event.id, type: event.type, attempts, error: lastError },
        "Webhook esgotou as tentativas (dead)",
      );
      return "dead";
    }
    logger.warn(
      { eventId: event.id, type: event.type, attempts, error: lastError },
      "Webhook falhou; nova tentativa agendada",
    );
    return "retry_scheduled";
  }

  async function runDue(limit: number): Promise<Omit<ProcessDueSummary, "ran">> {
    const summary = { processed: 0, retried: 0, dead: 0, skipped: 0 };
    const ids = await store.listDue(clock.now(), limit);
    for (const id of ids) {
      const outcome = await process(id);
      if (outcome === "processed") summary.processed++;
      else if (outcome === "retry_scheduled") summary.retried++;
      else if (outcome === "dead") summary.dead++;
      else summary.skipped++;
    }
    return summary;
  }

  async function processDue(options: { limit?: number } = {}): Promise<ProcessDueSummary> {
    const limit = positiveInt(options.limit ?? 50, "limit");
    if (!config.lock) return { ran: true, ...(await runDue(limit)) };
    const result = await config.lock.tryRun(INBOX_LOCK_NAME, () => runDue(limit));
    if (!result.ran) return { ran: false, processed: 0, retried: 0, dead: 0, skipped: 0 };
    return { ran: true, ...result.value };
  }

  async function reprocess(
    id: string,
    options: { includeProcessed?: boolean } = {},
  ): Promise<ProcessOutcome | "not_found" | "not_resettable"> {
    const existing = await store.get(id);
    if (!existing) return "not_found";
    if (existing.status !== "pending") {
      const reset = await store.reset(id, clock.now(), options.includeProcessed ?? false);
      if (!reset) return "not_resettable";
      logger.info({ eventId: id, from: existing.status }, "Webhook reenfileirado manualmente");
    }
    return process(id, { force: true });
  }

  async function purge(): Promise<number> {
    return store.purgeProcessed(new Date(clock.now().getTime() - retentionMs));
  }

  return { receive, process, processDue, reprocess, purge };
}

function positiveInt(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} precisa ser inteiro >= 1`);
  }
  return value;
}
