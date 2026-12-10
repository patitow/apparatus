import {
  type ChargeDetail,
  type CustomerInput,
  type InvoiceSettings,
  type PaymentGateway,
  PaymentGatewayError,
  type ProviderSubscription,
  type SubscriptionInput,
} from "@patitow/payments";
import {
  ASAAS_PROVIDER,
  type AsaasClient,
  type AsaasClientOptions,
  createAsaasClient,
  isRecord,
} from "./client.ts";
import {
  asaasPhoneFields,
  asaasToCents,
  centsToAsaas,
  chargeStatusFromAsaas,
  fromAsaasCycle,
  fromAsaasMethod,
  httpsOrNull,
  textOrNull,
  toAsaasCycle,
} from "./mapping.ts";

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const MAX_ID_LENGTH = 80;

export type AsaasGatewayOptions = AsaasClientOptions & {
  /**
   * Desliga os e-mails e SMS de cobrança que o Asaas manda ao cliente (padrão `true`): o aviso
   * fica com o seu sistema. Passe `false` para deixar o Asaas notificar.
   */
  notificationDisabled?: boolean;
  /**
   * Configuração de nota fiscal aplicada automaticamente a cada assinatura criada. Opcional:
   * sem ela, nada é configurado (e `configureInvoice` continua disponível).
   */
  invoiceSettings?: InvoiceSettings;
  /** Cliente já pronto (testes). Se presente, `apiKey`/`baseUrl` não são usados para criar outro. */
  client?: AsaasClient;
};

/**
 * Adaptador da porta `PaymentGateway` para o Asaas v3. Toda a tradução de nomes, valor, telefone,
 * erro e status fica aqui. Valores entram e saem em centavos.
 */
export function createAsaasGateway(options: AsaasGatewayOptions): PaymentGateway {
  const client = options.client ?? createAsaasClient(options);
  const notificationDisabled = options.notificationDisabled ?? true;

  const invalid = (operation: string) =>
    new PaymentGatewayError({
      provider: ASAAS_PROVIDER,
      operation,
      reason: "invalid_response",
      status: 200,
      correlationId: "local",
      providerCodes: ["invalid_payload"],
    });

  const requireId = (payload: unknown, operation: string): string => {
    const id = isRecord(payload) ? textOrNull(payload.id, MAX_ID_LENGTH) : null;
    if (!id) throw invalid(operation);
    return id;
  };

  const path = (template: string, id: string) => template.replace(":id", encodeURIComponent(id));

  async function list(pathname: string, operation: string, query: Record<string, string> = {}) {
    const items: Record<string, unknown>[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const payload = await client.request("GET", pathname, operation, {
        query: { ...query, limit: PAGE_SIZE, offset: page * PAGE_SIZE },
      });
      if (!isRecord(payload) || !Array.isArray(payload.data)) throw invalid(operation);
      for (const item of payload.data) if (isRecord(item)) items.push(item);
      if (payload.hasMore !== true) break;
    }
    return items;
  }

  const toChargeDetail = (record: Record<string, unknown>, operation: string): ChargeDetail => ({
    id: requireId(record, operation),
    checkoutUrl: httpsOrNull(record.invoiceUrl),
    status: chargeStatusFromAsaas(record.status, record.deleted === true),
    amountCents: asaasToCents(record.value),
    dueDate: textOrNull(record.dueDate, 10),
    subscriptionId: textOrNull(record.subscription, MAX_ID_LENGTH),
    externalReference: textOrNull(record.externalReference),
  });

  const toSubscription = (record: Record<string, unknown>): ProviderSubscription => ({
    id: requireId(record, "listSubscriptions"),
    externalReference: textOrNull(record.externalReference),
    amountCents: asaasToCents(record.value),
    cycle: fromAsaasCycle(record.cycle),
    method: fromAsaasMethod(record.billingType),
    nextDueDate: textOrNull(record.nextDueDate, 10),
    active: record.deleted !== true && record.status === "ACTIVE",
  });

  async function findSubscriptions(customerId: string): Promise<ProviderSubscription[]> {
    const rows = await list("subscriptions", "listSubscriptions", { customer: customerId });
    const out: ProviderSubscription[] = [];
    for (const row of rows) {
      try {
        out.push(toSubscription(row));
      } catch {
        // Linha sem id válido: ignora em vez de derrubar a consulta inteira.
      }
    }
    return out;
  }

  async function findActiveByReference(customerId: string, externalReference: string) {
    const subs = await findSubscriptions(customerId);
    return subs.find((s) => s.active && s.externalReference === externalReference) ?? null;
  }

  async function configureInvoice(
    subscriptionId: string,
    settings: InvoiceSettings,
  ): Promise<void> {
    const p = path("subscriptions/:id/invoiceSettings", subscriptionId);
    try {
      await client.request("POST", p, "createInvoiceSettings", { body: settings });
    } catch (error) {
      // 400 = configuração já existe (ou corpo inválido; o PUT repete o erro para quem chamou).
      if (!(error instanceof PaymentGatewayError) || error.status !== 400) throw error;
      await client.request("PUT", p, "updateInvoiceSettings", { body: settings });
    }
  }

  /**
   * Aplica a nota fiscal configurada (idempotente: POST ou PUT). Também na assinatura reaproveitada,
   * para que uma falha aqui seja corrigida repetindo `createSubscription`.
   */
  async function withInvoice(id: string, reused: boolean) {
    if (options.invoiceSettings) await configureInvoice(id, options.invoiceSettings);
    return { id, reused };
  }

  async function ignoreNotFound(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      // Já removido (repetição ou painel): o objetivo foi atingido.
      if (error instanceof PaymentGatewayError && error.reason === "not_found") return;
      throw error;
    }
  }

  return {
    provider: ASAAS_PROVIDER,

    async findCustomerId(externalReference) {
      const payload = await client.request("GET", "customers", "listCustomers", {
        query: { externalReference, limit: 10 },
      });
      if (!isRecord(payload) || !Array.isArray(payload.data)) throw invalid("listCustomers");
      for (const item of payload.data) {
        if (
          !isRecord(item) ||
          item.externalReference !== externalReference ||
          item.deleted === true
        )
          continue;
        const id = textOrNull(item.id, MAX_ID_LENGTH);
        if (id) return id;
      }
      return null;
    },

    async createCustomer(input: CustomerInput) {
      const payload = await client.request("POST", "customers", "createCustomer", {
        body: {
          name: input.name,
          externalReference: input.externalReference,
          notificationDisabled,
          ...(input.email ? { email: input.email } : {}),
          ...(input.taxId ? { cpfCnpj: input.taxId } : {}),
          ...asaasPhoneFields(input.phone),
        },
      });
      return { id: requireId(payload, "createCustomer") };
    },

    async createCharge(input) {
      const payload = await client.request("POST", "payments", "createPayment", {
        long: input.method === "CREDIT_CARD",
        body: {
          customer: input.customerId,
          billingType: input.method,
          value: centsToAsaas(input.amountCents),
          dueDate: input.dueDate,
          externalReference: input.externalReference,
          ...(input.description ? { description: input.description } : {}),
        },
      });
      const id = requireId(payload, "createPayment");
      return { id, checkoutUrl: isRecord(payload) ? httpsOrNull(payload.invoiceUrl) : null };
    },

    async getCharge(chargeId) {
      const payload = await client.request("GET", path("payments/:id", chargeId), "getPayment");
      if (!isRecord(payload)) throw invalid("getPayment");
      return toChargeDetail(payload, "getPayment");
    },

    cancelCharge: (chargeId) =>
      ignoreNotFound(() =>
        client.request("DELETE", path("payments/:id", chargeId), "deletePayment"),
      ),

    async refundCharge(chargeId, amountCents) {
      await client.request("POST", path("payments/:id/refund", chargeId), "refundPayment", {
        body: amountCents === undefined ? {} : { value: centsToAsaas(amountCents) },
      });
    },

    async createSubscription(input: SubscriptionInput) {
      if (!input.externalReference?.trim()) {
        throw new PaymentGatewayError({
          provider: ASAAS_PROVIDER,
          operation: "createSubscription",
          reason: "invalid_request",
          status: 0,
          correlationId: "local",
          providerCodes: ["missing_external_reference"],
        });
      }
      // Antes de criar: uma tentativa anterior pode ter criado e estourado o timeout.
      const existing = await findActiveByReference(input.customerId, input.externalReference);
      if (existing) return withInvoice(existing.id, true);

      let id: string;
      try {
        const payload = await client.request("POST", "subscriptions", "createSubscription", {
          long: true,
          body: {
            customer: input.customerId,
            billingType: input.method,
            value: centsToAsaas(input.amountCents),
            cycle: toAsaasCycle(input.cycle),
            nextDueDate: input.nextDueDate,
            externalReference: input.externalReference,
            ...(input.description ? { description: input.description } : {}),
            ...(input.cardToken ? { creditCardToken: input.cardToken } : {}),
          },
        });
        id = requireId(payload, "createSubscription");
      } catch (error) {
        // Timeout ou queda: o Asaas pode ter criado mesmo assim. Confere antes de devolver o erro.
        if (error instanceof PaymentGatewayError && error.retryable) {
          const after = await findActiveByReference(
            input.customerId,
            input.externalReference,
          ).catch(() => null);
          if (after) return withInvoice(after.id, true);
        }
        throw error;
      }
      return withInvoice(id, false);
    },

    cancelSubscription: (subscriptionId) =>
      ignoreNotFound(() =>
        client.request("DELETE", path("subscriptions/:id", subscriptionId), "deleteSubscription"),
      ),

    findSubscriptions,

    async listSubscriptionCharges(subscriptionId) {
      const rows = await list(
        path("subscriptions/:id/payments", subscriptionId),
        "listSubscriptionPayments",
      );
      const out: ChargeDetail[] = [];
      for (const row of rows) {
        try {
          out.push(toChargeDetail(row, "listSubscriptionPayments"));
        } catch {
          // Linha sem id válido: ignora.
        }
      }
      return out;
    },

    configureInvoice,
  };
}
