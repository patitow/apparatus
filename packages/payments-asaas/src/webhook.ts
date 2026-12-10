import {
  constantTimeEqual,
  headerValue,
  type ParsedWebhook,
  type PaymentEvent,
  type PaymentWebhookParser,
  PaymentWebhookPayloadError,
  type WebhookHeaders,
} from "@patitow/payments";
import { ASAAS_PROVIDER, isRecord } from "./client.ts";
import {
  ASAAS_EVENT_KIND,
  asaasToCents,
  httpsOrNull,
  sumDoneRefundsCents,
  textOrNull,
} from "./mapping.ts";

/** Header em que o Asaas manda o token configurado no webhook. */
export const ASAAS_WEBHOOK_TOKEN_HEADER = "asaas-access-token";
const MAX_ID_LENGTH = 128;

/**
 * Entrada do webhook do Asaas: confere o token (tempo constante) e normaliza `PAYMENT_*` e
 * `SUBSCRIPTION_*` para `PaymentEvent`. Dados de cartão do payload nunca são copiados.
 */
export function createAsaasWebhookParser(options: { webhookToken: string }): PaymentWebhookParser {
  const expected = options.webhookToken?.trim() ?? "";

  return {
    provider: ASAAS_PROVIDER,

    authenticate(headers: WebhookHeaders) {
      // Headers do Node vêm em minúsculas; aceita também outras grafias.
      let raw = headers[ASAAS_WEBHOOK_TOKEN_HEADER];
      if (raw === undefined) {
        const key = Object.keys(headers).find(
          (k) => k.toLowerCase() === ASAAS_WEBHOOK_TOKEN_HEADER,
        );
        raw = key ? headers[key] : undefined;
      }
      return constantTimeEqual(headerValue(raw), expected);
    },

    parse(body: unknown): ParsedWebhook | null {
      if (!isRecord(body)) throw new PaymentWebhookPayloadError("corpo não é objeto");
      const id = textOrNull(body.id, MAX_ID_LENGTH);
      const type = body.event;
      if (!id) throw new PaymentWebhookPayloadError("sem id do evento");
      if (typeof type !== "string") throw new PaymentWebhookPayloadError("sem tipo do evento");
      const kind = ASAAS_EVENT_KIND[type];
      if (!kind) return null;

      const base = {
        kind,
        eventId: id,
        provider: ASAAS_PROVIDER,
        amountCents: null,
        refundedCents: null,
        dueDate: null,
        checkoutUrl: null,
      };

      if (kind === "SUBSCRIPTION_ENDED") {
        const sub = body.subscription;
        const subscriptionId = isRecord(sub) ? textOrNull(sub.id) : null;
        if (!subscriptionId)
          throw new PaymentWebhookPayloadError("evento de assinatura sem assinatura");
        const event: PaymentEvent = {
          ...base,
          chargeId: null,
          subscriptionId,
          externalReference: isRecord(sub) ? textOrNull(sub.externalReference) : null,
        };
        return { id, event };
      }

      const payment = body.payment;
      if (!isRecord(payment))
        throw new PaymentWebhookPayloadError("evento de cobrança sem cobrança");
      const chargeId = textOrNull(payment.id);
      if (!chargeId) throw new PaymentWebhookPayloadError("cobrança sem id");
      const event: PaymentEvent = {
        ...base,
        chargeId,
        subscriptionId: textOrNull(payment.subscription),
        amountCents: asaasToCents(payment.value),
        refundedCents: kind === "PARTIALLY_REFUNDED" ? sumDoneRefundsCents(payment.refunds) : null,
        dueDate: textOrNull(payment.dueDate, 10),
        checkoutUrl: httpsOrNull(payment.invoiceUrl),
        externalReference: textOrNull(payment.externalReference),
      };
      return { id, event };
    },
  };
}
