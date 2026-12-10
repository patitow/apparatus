import { PaymentGatewayError, type PaymentGatewayErrorReason } from "@patitow/payments";

export const ASAAS_PROVIDER = "asaas";
export const DEFAULT_TIMEOUT_MS = 15_000;
/** O Asaas recomenda esperar bastante na criação de assinatura e de cobrança de cartão. */
export const LONG_TIMEOUT_MS = 60_000;
const MAX_ERROR_CODES = 5;

export type AsaasClientOptions = {
  /** Chave da API (`$aact_prod_...` ou `$aact_hmlg_...`). Só no servidor. */
  apiKey: string;
  /** Base já com `/v3`: `https://api.asaas.com/v3` ou `https://api-sandbox.asaas.com/v3`. */
  baseUrl: string;
  /** O Asaas exige `User-Agent`. Use o nome do seu sistema. */
  userAgent?: string;
  /** `fetch` injetável (testes, proxy). Padrão: o global. */
  fetch?: typeof fetch;
  timeoutMs?: number;
  longTimeoutMs?: number;
  /** Gera o id de correlação dos erros. Padrão: `crypto.randomUUID()`. */
  newCorrelationId?: () => string;
};

export type RequestOptions = {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Usa o timeout longo (criação de assinatura, cobrança de cartão). */
  long?: boolean;
};

export type AsaasClient = {
  request(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    operation: string,
    options?: RequestOptions,
  ): Promise<unknown>;
};

/**
 * Cliente HTTP mínimo da API Asaas v3: header `access_token` (não é Bearer), `User-Agent`,
 * JSON, timeout por chamada, sem seguir redirect. Toda falha vira `PaymentGatewayError` com
 * motivo genérico; os códigos do Asaas ficam em `providerCodes`, só para log.
 */
export function createAsaasClient(options: AsaasClientOptions): AsaasClient {
  const apiKey = options.apiKey?.trim() ?? "";
  const baseUrl = options.baseUrl?.trim().replace(/\/+$/, "") ?? "";
  if (!apiKey) throw new Error("Asaas: chave da API ausente");
  if (!baseUrl) throw new Error("Asaas: URL da API ausente");
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const userAgent = options.userAgent ?? "apparatus-payments-asaas";
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const longTimeoutMs = Math.max(options.longTimeoutMs ?? LONG_TIMEOUT_MS, timeoutMs);
  const newCorrelationId = options.newCorrelationId ?? (() => globalThis.crypto.randomUUID());

  return {
    async request(method, path, operation, req = {}) {
      const correlationId = newCorrelationId();
      const fail = (reason: PaymentGatewayErrorReason, status: number, codes: string[] = []) =>
        new PaymentGatewayError({
          provider: ASAAS_PROVIDER,
          operation,
          reason,
          status,
          correlationId,
          providerCodes: codes,
        });

      const url = new URL(`${baseUrl}/${path.replace(/^\/+/, "")}`);
      for (const [k, v] of Object.entries(req.query ?? {})) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
      const hasBody = req.body !== undefined;
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method,
          redirect: "manual",
          headers: {
            Accept: "application/json",
            "User-Agent": userAgent,
            access_token: apiKey,
            ...(hasBody ? { "Content-Type": "application/json" } : {}),
          },
          ...(hasBody ? { body: JSON.stringify(req.body) } : {}),
          signal: AbortSignal.timeout(req.long ? longTimeoutMs : timeoutMs),
        });
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        throw name === "TimeoutError" || name === "AbortError"
          ? fail("timeout", 0, ["timeout"])
          : fail("unavailable", 0, ["network"]);
      }

      if (response.status >= 300 && response.status < 400) {
        throw fail("unavailable", response.status, ["redirect"]);
      }
      const payload = await readJson(response);
      if (!response.ok) {
        throw fail(reasonForStatus(response.status), response.status, errorCodes(payload));
      }
      return payload;
    },
  };
}

function reasonForStatus(status: number): PaymentGatewayErrorReason {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 400) return "invalid_request";
  if (status === 408 || status === 429 || status >= 500) return "unavailable";
  return "rejected";
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Códigos de erro do Asaas (`{ errors: [{ code, description }] }`). A descrição fica fora: pode ecoar dado pessoal. */
function errorCodes(payload: unknown): string[] {
  if (!isRecord(payload) || !Array.isArray(payload.errors)) return [];
  const codes: string[] = [];
  for (const item of payload.errors) {
    if (codes.length >= MAX_ERROR_CODES) break;
    if (isRecord(item) && typeof item.code === "string" && item.code.trim()) {
      codes.push(item.code.trim().slice(0, 80));
    }
  }
  return codes;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
