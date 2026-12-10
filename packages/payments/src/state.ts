import type { PaymentEventKind } from "./events.ts";

/** Estado local de uma cobrança. */
export const PAYMENT_STATES = ["PENDING", "OVERDUE", "PAID", "REFUNDED", "CANCELLED"] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

/**
 * - `applied`: o estado mudou; aplique os efeitos (liberar acesso, lançar financeiro).
 * - `duplicate`: já estava no estado de destino; não repita efeitos (idempotente).
 * - `no_state_change`: o evento vale (ex.: devolução parcial), mas o estado não muda.
 * - `stale`: evento atrasado ou fora de ordem (ex.: OVERDUE depois de PAID); ignore.
 * - `rejected`: transição proibida (ex.: CANCELLED em cobrança paga); ignore e registre.
 * - `not_applicable`: o evento não é de cobrança (SUBSCRIPTION_ENDED).
 */
export type TransitionOutcome =
  | "applied"
  | "duplicate"
  | "no_state_change"
  | "stale"
  | "rejected"
  | "not_applicable";

export type Transition = {
  /** Estado depois do evento (igual ao anterior quando nada muda). `null` só se já era `null`. */
  readonly state: PaymentState | null;
  readonly changed: boolean;
  readonly outcome: TransitionOutcome;
};

type Rule = { to: PaymentState; from: readonly (PaymentState | null)[] };

/**
 * Tabela de transições. `from` lista os estados de onde o evento leva a `to`.
 * `null` = cobrança ainda desconhecida localmente (o webhook chegou antes da gravação).
 */
const RULES: Record<Exclude<PaymentEventKind, "SUBSCRIPTION_ENDED">, Rule> = {
  CREATED: { to: "PENDING", from: [null] },
  // Dinheiro recebido vence: PAID vale até sobre cobrança cancelada localmente.
  PAID: { to: "PAID", from: [null, "PENDING", "OVERDUE", "CANCELLED"] },
  OVERDUE: { to: "OVERDUE", from: [null, "PENDING"] },
  REFUNDED: { to: "REFUNDED", from: ["PAID"] },
  PARTIALLY_REFUNDED: { to: "PAID", from: [] },
  CHARGEBACK_REVERSED: { to: "PAID", from: ["REFUNDED"] },
  UNDONE: { to: "PENDING", from: ["PAID"] },
  CANCELLED: { to: "CANCELLED", from: [null, "PENDING", "OVERDUE"] },
  CARD_REFUSED: { to: "CANCELLED", from: [null, "PENDING", "OVERDUE"] },
};

/** Estados "à frente" de cada evento: chegar neles depois significa evento atrasado. */
const STALE_FROM: Partial<Record<PaymentEventKind, readonly PaymentState[]>> = {
  CREATED: ["PENDING", "OVERDUE", "PAID", "REFUNDED", "CANCELLED"],
  OVERDUE: ["PAID", "REFUNDED", "CANCELLED"],
  UNDONE: ["REFUNDED", "CANCELLED", "OVERDUE"],
  CARD_REFUSED: ["PAID", "REFUNDED"],
};

/**
 * Próximo estado de uma cobrança dado um evento. Função pura, total e idempotente:
 * aplicar o mesmo evento duas vezes devolve `duplicate` na segunda, e nunca há efeito duplicado.
 */
export function nextPaymentState(current: PaymentState | null, kind: PaymentEventKind): Transition {
  if (kind === "SUBSCRIPTION_ENDED") {
    return { state: current, changed: false, outcome: "not_applicable" };
  }
  if (kind === "PARTIALLY_REFUNDED") {
    return current === "PAID"
      ? { state: current, changed: false, outcome: "no_state_change" }
      : { state: current, changed: false, outcome: "rejected" };
  }
  const rule = RULES[kind];
  if (current === rule.to) return { state: current, changed: false, outcome: "duplicate" };
  if (rule.from.includes(current)) return { state: rule.to, changed: true, outcome: "applied" };
  if (current !== null && STALE_FROM[kind]?.includes(current)) {
    return { state: current, changed: false, outcome: "stale" };
  }
  return { state: current, changed: false, outcome: "rejected" };
}

/** Status de uma cobrança como o provedor informa numa consulta (não num webhook). */
export type RemoteChargeStatus =
  | "PENDING"
  | "OVERDUE"
  | "PAID"
  | "REFUNDED"
  | "CANCELLED"
  | "OTHER";

/**
 * Reconciliação: qual evento leva o estado local ao estado do provedor, ou `null` se já
 * estão iguais (ou se o status remoto é desconhecido). Use num job periódico para cobrir
 * webhook perdido.
 */
export function eventToConverge(
  local: PaymentState | null,
  remote: RemoteChargeStatus,
): PaymentEventKind | null {
  switch (remote) {
    case "PAID":
      if (local === "REFUNDED") return "CHARGEBACK_REVERSED";
      return local === "PAID" ? null : "PAID";
    case "OVERDUE":
      if (local === "PAID") return "UNDONE";
      return local === null || local === "PENDING" ? "OVERDUE" : null;
    case "PENDING":
      if (local === "PAID") return "UNDONE";
      return local === null ? "CREATED" : null;
    case "REFUNDED":
      return local === "PAID" ? "REFUNDED" : null;
    case "CANCELLED":
      return local === null || local === "PENDING" || local === "OVERDUE" ? "CANCELLED" : null;
    default:
      return null;
  }
}
