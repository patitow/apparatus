/**
 * Portas: tudo que o núcleo precisa do mundo de fora. O núcleo não sabe de banco, framework
 * nem relógio do sistema. Quem usa injeta implementações (Postgres, Redis, memória nos testes).
 * O kit `@patitow/payments/testing` tem suítes de conformidade para cada porta de armazenamento.
 */

/** Relógio injetável: testes controlam o tempo. */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/**
 * Logger estruturado, no formato do pino (`log.info({ ... }, "mensagem")`).
 * O núcleo nunca coloca payload, token ou dado pessoal nos campos.
 */
export interface Logger {
  debug(fields: Record<string, unknown>, message: string): void;
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

export const silentLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};

// ---------------------------------------------------------------------------
// Inbox de webhook
// ---------------------------------------------------------------------------

/** `pending` (a processar ou aguardando nova tentativa), `processed` ou `dead` (esgotou). */
export type WebhookEventStatus = "pending" | "processed" | "dead";

export type NewWebhookEvent = {
  /** Id do evento no provedor. Chave única: é o que torna a gravação idempotente. */
  id: string;
  provider: string;
  /** Tipo do evento (normalizado, ex. `PAID`). Escolhe o handler. */
  type: string;
  /** Corpo a guardar (o evento normalizado). Precisa ser serializável em JSON. */
  payload: unknown;
  /** Eventos com a mesma chave são processados em ordem de chegada. `null` = sem ordem. */
  orderKey: string | null;
  receivedAt: Date;
};

export type StoredWebhookEvent = NewWebhookEvent & {
  status: WebhookEventStatus;
  /** Tentativas que falharam. */
  attempts: number;
  /** Não processar antes disso (backoff). */
  nextAttemptAt: Date;
  /** Trava de processamento: enquanto no futuro, outro worker não pega o evento. */
  lockedUntil: Date | null;
  /** Dono da trava atual. Só quem tem o token conclui ou registra falha. */
  lockToken: string | null;
  /** Erro curto e sem dado pessoal da última falha. */
  lastError: string | null;
  processedAt: Date | null;
};

export type ClaimOptions = {
  now: Date;
  lockUntil: Date;
  lockToken: string;
  /** Ignora o backoff (reentrega do provedor, reprocessamento manual). */
  ignoreBackoff: boolean;
};

export type FailureUpdate = {
  lockToken: string;
  attempts: number;
  lastError: string;
  nextAttemptAt: Date;
  /** `true` = esgotou as tentativas: vira `dead`. */
  dead: boolean;
};

/**
 * Armazenamento da inbox. Em Postgres: tabela com `id` como chave primária (ver docs/pagamentos.md).
 * Requisitos (verificados pela suíte de conformidade):
 * - `insertIfAbsent` é atômico: duas chamadas concorrentes com o mesmo id gravam uma vez só.
 * - `claim` é atômico: no máximo um chamador recebe o evento por vez.
 */
export interface WebhookEventStore {
  /** Grava se o id não existe (`INSERT ... ON CONFLICT DO NOTHING`). Devolve a linha atual. */
  insertIfAbsent(event: NewWebhookEvent): Promise<{ inserted: boolean; event: StoredWebhookEvent }>;
  get(id: string): Promise<StoredWebhookEvent | null>;
  /**
   * Reserva o evento para processar e devolve-o, ou `null`. Só reserva se: `pending`, sem trava
   * ativa (`lockedUntil` nulo ou `<= now`), backoff vencido (salvo `ignoreBackoff`) e nenhum
   * outro evento `pending` com o mesmo `orderKey` recebido antes (empate: menor id).
   */
  claim(id: string, options: ClaimOptions): Promise<StoredWebhookEvent | null>;
  /** Marca `processed` e solta a trava. Só se `lockToken` ainda for o dono. Devolve se aplicou. */
  markProcessed(id: string, lockToken: string, processedAt: Date): Promise<boolean>;
  /** Registra falha e solta a trava. Só se `lockToken` ainda for o dono. Devolve se aplicou. */
  markFailed(id: string, update: FailureUpdate): Promise<boolean>;
  /** Ids `pending` com `nextAttemptAt <= now`, mais antigos primeiro (receivedAt, id). */
  listDue(now: Date, limit: number): Promise<string[]>;
  /**
   * Volta um evento `dead` (ou `processed`, se `includeProcessed`) para `pending`, zera tentativas
   * e backoff. Devolve se mudou algo.
   */
  reset(id: string, now: Date, includeProcessed: boolean): Promise<boolean>;
  /** Apaga eventos `processed` com `processedAt < before`. Devolve quantos. */
  purgeProcessed(before: Date): Promise<number>;
}

// ---------------------------------------------------------------------------
// Idempotência de requisição (Idempotency-Key)
// ---------------------------------------------------------------------------

export type StoredResponse = { status: number; body: unknown };

export type IdempotencyReservation =
  /** Este chamador reservou a chave: execute e depois `complete` ou `release`. */
  | { kind: "reserved"; token: string }
  /** Já concluída antes: devolva a resposta guardada sem executar. */
  | { kind: "replay"; response: StoredResponse }
  /** Outra requisição com a mesma chave está em andamento. */
  | { kind: "busy" }
  /** Mesma chave com corpo diferente (fingerprint não bate): erro do cliente. */
  | { kind: "mismatch" };

export type ReserveOptions = {
  now: Date;
  token: string;
  /** Hash do corpo/rota. Mesma chave com fingerprint diferente devolve `mismatch`. */
  fingerprint: string;
  /** Até quando a reserva vale; depois, outra requisição pode assumir (dono morreu). */
  leaseUntil: Date;
};

/**
 * Armazenamento de chaves de idempotência. Diferente de gravar a resposta no fim, aqui a chave é
 * **reservada antes** de executar (`INSERT ... ON CONFLICT` com estado `in_progress`), então duas
 * requisições simultâneas não executam as duas.
 */
export interface IdempotencyStore {
  /**
   * Atômico. Reserva se a chave não existe, se a reserva anterior venceu (`leaseUntil <= now`) ou se
   * a resposta guardada expirou (`expiresAt <= now`).
   */
  reserve(key: string, options: ReserveOptions): Promise<IdempotencyReservation>;
  /** Guarda a resposta (só o dono do token). Devolve se aplicou. */
  complete(key: string, token: string, response: StoredResponse, expiresAt: Date): Promise<boolean>;
  /** Solta a reserva sem guardar resposta (falha transitória: o cliente pode repetir). */
  release(key: string, token: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Trava de job
// ---------------------------------------------------------------------------

/**
 * Trava exclusiva entre processos (ex.: `pg_try_advisory_lock`). Tentativa única: se outro processo
 * tem a trava, não espera e devolve `{ ran: false }`.
 */
export interface JobLock {
  tryRun<T>(name: string, fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>;
}
