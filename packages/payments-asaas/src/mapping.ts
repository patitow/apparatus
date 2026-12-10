import { Money } from "@patitow/br/money";
import { normalizeBrPhone } from "@patitow/br/phone";
import type {
  PaymentEventKind,
  PaymentMethod,
  RemoteChargeStatus,
  SubscriptionCycle,
} from "@patitow/payments";

/**
 * Tradução entre os nomes do Asaas e os tipos da porta. Tudo puro, sem I/O.
 * Valores: o Asaas usa `number` em reais (`24.9`); a porta usa centavos inteiros.
 */

/** Eventos de webhook do Asaas. Os ausentes são ignorados (`parse` devolve `null`). */
export const ASAAS_EVENT_KIND: Readonly<Record<string, PaymentEventKind>> = {
  PAYMENT_CREATED: "CREATED",
  PAYMENT_CONFIRMED: "PAID",
  PAYMENT_RECEIVED: "PAID",
  PAYMENT_OVERDUE: "OVERDUE",
  // Estorno concluído e chargeback aberto. PAYMENT_REFUND_IN_PROGRESS fica de fora: vale o final.
  PAYMENT_REFUNDED: "REFUNDED",
  PAYMENT_CHARGEBACK_REQUESTED: "REFUNDED",
  PAYMENT_PARTIALLY_REFUNDED: "PARTIALLY_REFUNDED",
  PAYMENT_AWAITING_CHARGEBACK_REVERSAL: "CHARGEBACK_REVERSED",
  PAYMENT_RECEIVED_IN_CASH_UNDONE: "UNDONE",
  PAYMENT_DELETED: "CANCELLED",
  PAYMENT_REPROVED_BY_RISK_ANALYSIS: "CANCELLED",
  PAYMENT_CREDIT_CARD_CAPTURE_REFUSED: "CARD_REFUSED",
  SUBSCRIPTION_DELETED: "SUBSCRIPTION_ENDED",
  SUBSCRIPTION_INACTIVATED: "SUBSCRIPTION_ENDED",
};

/** Status de cobrança do Asaas (consulta) para o status remoto da porta. */
export const ASAAS_CHARGE_STATUS: Readonly<Record<string, RemoteChargeStatus>> = {
  PENDING: "PENDING",
  AWAITING_RISK_ANALYSIS: "PENDING",
  CONFIRMED: "PAID",
  RECEIVED: "PAID",
  RECEIVED_IN_CASH: "PAID",
  OVERDUE: "OVERDUE",
  REFUNDED: "REFUNDED",
  CHARGEBACK_REQUESTED: "REFUNDED",
  CHARGEBACK_DISPUTE: "REFUNDED",
};

const TO_ASAAS_CYCLE: Readonly<Record<SubscriptionCycle, string>> = {
  WEEKLY: "WEEKLY",
  MONTHLY: "MONTHLY",
  QUARTERLY: "QUARTERLY",
  SEMIANNUAL: "SEMIANNUALLY",
  YEARLY: "YEARLY",
};

const FROM_ASAAS_CYCLE: Readonly<Record<string, SubscriptionCycle>> = {
  WEEKLY: "WEEKLY",
  MONTHLY: "MONTHLY",
  QUARTERLY: "QUARTERLY",
  SEMIANNUALLY: "SEMIANNUAL",
  YEARLY: "YEARLY",
};

export function toAsaasCycle(cycle: SubscriptionCycle): string {
  return TO_ASAAS_CYCLE[cycle];
}

export function fromAsaasCycle(value: unknown): SubscriptionCycle | null {
  return typeof value === "string" ? (FROM_ASAAS_CYCLE[value] ?? null) : null;
}

export function fromAsaasMethod(value: unknown): PaymentMethod | null {
  return value === "PIX" || value === "BOLETO" || value === "CREDIT_CARD" ? value : null;
}

export function chargeStatusFromAsaas(status: unknown, deleted: boolean): RemoteChargeStatus {
  if (deleted) return "CANCELLED";
  return typeof status === "string" ? (ASAAS_CHARGE_STATUS[status] ?? "OTHER") : "OTHER";
}

/** Centavos -> `number` em reais para o Asaas. Rejeita valor não inteiro ou <= 0. */
export function centsToAsaas(amountCents: number, field = "amountCents"): number {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError(`${field} precisa ser inteiro positivo em centavos`);
  }
  return Money.fromCents(amountCents).toGatewayNumber();
}

/** `number` em reais do Asaas -> centavos, ou `null` se ausente ou com mais de 2 casas. */
export function asaasToCents(value: unknown): number | null {
  if (typeof value !== "number") return null;
  try {
    return Money.fromGatewayNumber(value).toNumber();
  } catch {
    return null;
  }
}

/** Telefone em `phone` (fixo) ou `mobilePhone` (celular), só dígitos com DDD, como o Asaas pede. */
export function asaasPhoneFields(raw: string | undefined): {
  phone?: string;
  mobilePhone?: string;
} {
  if (!raw) return {};
  const parsed = normalizeBrPhone(raw);
  if (!parsed) return {};
  const local = `${parsed.ddd}${parsed.number}`;
  return parsed.mobile ? { mobilePhone: local } : { phone: local };
}

/** URL https curta, ou `null`. Evita guardar link de outro esquema vindo do provedor. */
export function httpsOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.startsWith("https://") && trimmed.length <= 2000 ? trimmed : null;
}

export function textOrNull(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

/** Soma, em centavos, as devoluções concluídas (`status: "DONE"`) de uma cobrança. */
export function sumDoneRefundsCents(refunds: unknown): number | null {
  if (!Array.isArray(refunds)) return null;
  let total = Money.zero();
  for (const r of refunds) {
    if (typeof r !== "object" || r === null) continue;
    const { status, value } = r as { status?: unknown; value?: unknown };
    if (status !== "DONE") continue;
    const cents = asaasToCents(value);
    if (cents !== null) total = total.add(Money.fromCents(cents));
  }
  return total.toNumber();
}
