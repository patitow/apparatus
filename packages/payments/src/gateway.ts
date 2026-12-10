import type { PaymentEvent } from "./events.ts";
import type { RemoteChargeStatus } from "./state.ts";

/**
 * Porta do gateway de pagamento: o que o sistema pede ao provedor. Nada aqui fala a língua de um
 * provedor (nomes de campo, códigos de erro, formato de telefone ou de valor). Dinheiro sempre em
 * centavos inteiros; o adaptador converte na borda.
 */

export type PaymentMethod = "PIX" | "BOLETO" | "CREDIT_CARD";
export type SubscriptionCycle = "WEEKLY" | "MONTHLY" | "QUARTERLY" | "SEMIANNUAL" | "YEARLY";

export type CustomerInput = {
  name: string;
  email?: string;
  /** Telefone bruto (com ou sem +55). O adaptador normaliza. */
  phone?: string;
  /** CPF ou CNPJ só com dígitos (ou alfanumérico). Vários provedores exigem para PIX e boleto. */
  taxId?: string;
  /** Id local, para achar o cliente de novo sem duplicar. */
  externalReference: string;
};

export type ChargeInput = {
  customerId: string;
  amountCents: number;
  method: PaymentMethod;
  /** Data civil `yyyy-mm-dd`. */
  dueDate: string;
  description?: string;
  externalReference: string;
};

export type SubscriptionInput = {
  customerId: string;
  /** Valor de um ciclo, em centavos. */
  amountCents: number;
  cycle: SubscriptionCycle;
  method: PaymentMethod;
  /** Data civil da primeira cobrança. */
  nextDueDate: string;
  description?: string;
  /** Obrigatório para evitar duplicata: identifica a assinatura no seu sistema. */
  externalReference: string;
  /** Token de cartão já tokenizado no provedor (cartão sem checkout hospedado). */
  cardToken?: string;
};

export type Charge = {
  id: string;
  /** URL https da fatura ou checkout, quando o provedor devolve. */
  checkoutUrl: string | null;
};

export type ChargeDetail = Charge & {
  status: RemoteChargeStatus;
  amountCents: number | null;
  dueDate: string | null;
  subscriptionId: string | null;
  externalReference: string | null;
};

export type ProviderSubscription = {
  id: string;
  externalReference: string | null;
  amountCents: number | null;
  cycle: SubscriptionCycle | null;
  method: PaymentMethod | null;
  nextDueDate: string | null;
  /** Ativa e não removida. Assinatura encerrada não conta. */
  active: boolean;
};

/**
 * Configuração de nota fiscal de serviço da assinatura. O formato fiscal varia por provedor e
 * por município, então os campos extras passam como estão.
 */
export type InvoiceSettings = {
  municipalServiceId?: string;
  municipalServiceCode?: string;
  municipalServiceName?: string;
  observations?: string;
  [extra: string]: unknown;
};

/** Motivo genérico. Os códigos crus do provedor ficam em `providerCodes`, só para log. */
export type PaymentGatewayErrorReason =
  | "invalid_request"
  | "rejected"
  | "not_found"
  | "unauthorized"
  | "unavailable"
  | "timeout"
  | "invalid_response";

export class PaymentGatewayError extends Error {
  readonly provider: string;
  readonly operation: string;
  readonly reason: PaymentGatewayErrorReason;
  /** Status HTTP (0 = sem resposta). */
  readonly status: number;
  readonly correlationId: string;
  readonly providerCodes: readonly string[];

  constructor(fields: {
    provider: string;
    operation: string;
    reason: PaymentGatewayErrorReason;
    status: number;
    correlationId: string;
    providerCodes?: readonly string[];
  }) {
    super(
      `Falha no provedor de pagamento (${fields.provider}.${fields.operation}: ${fields.reason})`,
    );
    this.name = "PaymentGatewayError";
    this.provider = fields.provider;
    this.operation = fields.operation;
    this.reason = fields.reason;
    this.status = fields.status;
    this.correlationId = fields.correlationId;
    this.providerCodes = fields.providerCodes ?? [];
  }

  /** Erro em que repetir pode dar certo (rede, timeout, 5xx). */
  get retryable(): boolean {
    return this.reason === "unavailable" || this.reason === "timeout";
  }
}

/** Chamadas de saída. Todas lançam `PaymentGatewayError` em falha. */
export interface PaymentGateway {
  readonly provider: string;
  findCustomerId(externalReference: string): Promise<string | null>;
  createCustomer(input: CustomerInput): Promise<{ id: string }>;
  createCharge(input: ChargeInput): Promise<Charge>;
  getCharge(chargeId: string): Promise<ChargeDetail>;
  /** Remove cobrança ainda não paga. Já removida conta como sucesso. */
  cancelCharge(chargeId: string): Promise<void>;
  /**
   * Pede estorno (total sem `amountCents`, parcial com). O efeito local vem pelo evento
   * REFUNDED/PARTIALLY_REFUNDED do webhook, não desta chamada.
   */
  refundCharge(chargeId: string, amountCents?: number): Promise<void>;
  /**
   * Cria a assinatura sem duplicar: consulta `findSubscriptions` antes (e depois de timeout) e
   * devolve a ativa com o mesmo `externalReference`, se houver (`reused: true`).
   */
  createSubscription(input: SubscriptionInput): Promise<{ id: string; reused: boolean }>;
  /** Encerra a recorrência. Já encerrada conta como sucesso. */
  cancelSubscription(subscriptionId: string): Promise<void>;
  findSubscriptions(customerId: string): Promise<ProviderSubscription[]>;
  listSubscriptionCharges(subscriptionId: string): Promise<ChargeDetail[]>;
  /** Liga a emissão de nota fiscal da assinatura. Opcional: nem todo provedor emite. */
  configureInvoice?(subscriptionId: string, settings: InvoiceSettings): Promise<void>;
}

export type WebhookHeaders = Record<string, string | readonly string[] | undefined>;

/** Evento recebido pronto para `processor.receive`. */
export type ParsedWebhook = {
  /** Id do evento no provedor (chave de idempotência). */
  id: string;
  event: PaymentEvent;
};

/** Entrada do webhook. */
export interface PaymentWebhookParser {
  readonly provider: string;
  /** Confere o segredo do webhook em tempo constante. Nunca confie só no IP. */
  authenticate(headers: WebhookHeaders): boolean;
  /**
   * Evento normalizado, ou `null` quando o evento não interessa (tipo desconhecido).
   * Lança `PaymentWebhookPayloadError` quando o corpo não tem a forma esperada.
   */
  parse(body: unknown): ParsedWebhook | null;
}

export class PaymentWebhookPayloadError extends Error {
  constructor(detail = "corpo fora do formato esperado") {
    super(`Payload de webhook inválido: ${detail}`);
    this.name = "PaymentWebhookPayloadError";
  }
}
