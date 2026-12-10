/**
 * Eventos de cobrança normalizados. Cada adaptador (Asaas, outro) traduz o webhook do provedor
 * para estes tipos. Valores sempre em centavos inteiros (ver docs/dinheiro.md).
 */

export const PAYMENT_EVENT_KINDS = [
  "CREATED",
  "PAID",
  "OVERDUE",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
  "CHARGEBACK_REVERSED",
  "UNDONE",
  "CANCELLED",
  "CARD_REFUSED",
  "SUBSCRIPTION_ENDED",
] as const;

/**
 * - CREATED: cobrança criada (inclusive a gerada por assinatura).
 * - PAID: pagamento confirmado ou recebido.
 * - OVERDUE: venceu sem pagamento.
 * - REFUNDED: estorno total concluído ou chargeback aberto (o acesso deve ser revogado).
 * - PARTIALLY_REFUNDED: devolução parcial; só lançamento financeiro, o estado não muda.
 * - CHARGEBACK_REVERSED: disputa ganha; o dinheiro volta.
 * - UNDONE: pagamento desfeito no provedor; a cobrança volta a aberta.
 * - CANCELLED: cobrança removida ou reprovada na análise de risco.
 * - CARD_REFUSED: cartão recusado na captura; a cobrança é cancelada.
 * - SUBSCRIPTION_ENDED: assinatura encerrada no provedor (sem cobrança associada).
 */
export type PaymentEventKind = (typeof PAYMENT_EVENT_KINDS)[number];

export function isPaymentEventKind(value: unknown): value is PaymentEventKind {
  return typeof value === "string" && (PAYMENT_EVENT_KINDS as readonly string[]).includes(value);
}

export type PaymentEvent = {
  kind: PaymentEventKind;
  /** Id do evento no provedor (idempotência). `null` em eventos sintéticos (reconciliação). */
  eventId: string | null;
  /** Nome do provedor (`"asaas"`). */
  provider: string;
  /** Id da cobrança no provedor. `null` em SUBSCRIPTION_ENDED. */
  chargeId: string | null;
  /** Assinatura de origem, quando houver. */
  subscriptionId: string | null;
  /** Valor da cobrança em centavos. Em PAID, o valor efetivamente pago. */
  amountCents: number | null;
  /** PARTIALLY_REFUNDED: total já devolvido (acumulado), em centavos. */
  refundedCents: number | null;
  /** Data civil `yyyy-mm-dd`. */
  dueDate: string | null;
  /** URL https da fatura, quando houver. */
  checkoutUrl: string | null;
  /** Referência do sistema de quem usa (id local) que o provedor devolve. */
  externalReference: string | null;
};

/**
 * Chave de ordenação: eventos com a mesma chave são aplicados na ordem em que chegaram
 * (um PAID não passa na frente do CREATED da mesma cobrança).
 */
export function paymentEventOrderKey(
  e: Pick<PaymentEvent, "chargeId" | "subscriptionId">,
): string | null {
  if (e.chargeId) return `charge:${e.chargeId}`;
  if (e.subscriptionId) return `subscription:${e.subscriptionId}`;
  return null;
}
