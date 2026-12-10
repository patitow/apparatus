import { err, ok, type Result } from "./result.ts";

/** Regras de ambiente de um provedor (o adaptador exporta as suas, ex. `asaasEnvRules`). */
export type GatewayEnvRules = {
  provider: string;
  /** Prefixos da chave de produção (ex. `$aact_prod_`). */
  productionKeyPrefixes: readonly string[];
  /** Prefixos da chave de sandbox. */
  sandboxKeyPrefixes: readonly string[];
  /** Hosts da API de produção. */
  productionHosts: readonly string[];
  /** Hosts da API de sandbox. */
  sandboxHosts: readonly string[];
  /** Tamanho mínimo do token do webhook (padrão 32). */
  minWebhookTokenLength?: number;
};

export type GatewayEnvInput = {
  /** `true` em produção (ex. `NODE_ENV === "production"` e deploy de produção). */
  production: boolean;
  apiKey: string | undefined;
  baseUrl: string | undefined;
  webhookToken: string | undefined;
};

export type GatewayEnvIssue = {
  field: "apiKey" | "baseUrl" | "webhookToken";
  code:
    | "missing"
    | "not_production_key"
    | "not_production_url"
    | "not_https"
    | "invalid_url"
    | "key_url_mismatch"
    | "short_webhook_token";
  /** Mensagem sem o valor do segredo. */
  message: string;
};

export const DEFAULT_MIN_WEBHOOK_TOKEN_LENGTH = 32;

function hostOf(url: string): { host: string; https: boolean } | null {
  try {
    const u = new URL(url);
    return { host: u.hostname.toLowerCase(), https: u.protocol === "https:" };
  } catch {
    return null;
  }
}

function keyEnvironment(key: string, rules: GatewayEnvRules): "production" | "sandbox" | "unknown" {
  if (rules.productionKeyPrefixes.some((p) => key.startsWith(p))) return "production";
  if (rules.sandboxKeyPrefixes.some((p) => key.startsWith(p))) return "sandbox";
  return "unknown";
}

function urlEnvironment(
  host: string,
  rules: GatewayEnvRules,
): "production" | "sandbox" | "unknown" {
  if (rules.productionHosts.includes(host)) return "production";
  if (rules.sandboxHosts.includes(host)) return "sandbox";
  return "unknown";
}

/**
 * Valida a configuração do gateway. Função pura: recebe os valores, não lê `process.env`.
 * Em produção: chave de produção, URL https de produção e token de webhook longo.
 * Fora de produção: só confere que chave e URL são do mesmo ambiente (chave de produção contra a
 * URL de sandbox falha em silêncio no provedor; aqui falha no boot).
 */
export function validateGatewayEnv(
  input: GatewayEnvInput,
  rules: GatewayEnvRules,
): Result<void, GatewayEnvIssue[]> {
  const issues: GatewayEnvIssue[] = [];
  const name = rules.provider;
  const apiKey = input.apiKey?.trim() ?? "";
  const baseUrl = input.baseUrl?.trim() ?? "";
  const token = input.webhookToken?.trim() ?? "";
  const minToken = rules.minWebhookTokenLength ?? DEFAULT_MIN_WEBHOOK_TOKEN_LENGTH;

  const parsed = baseUrl ? hostOf(baseUrl) : null;
  if (baseUrl && !parsed) {
    issues.push({ field: "baseUrl", code: "invalid_url", message: `${name}: URL da API inválida` });
  }
  if (parsed && !parsed.https) {
    issues.push({
      field: "baseUrl",
      code: "not_https",
      message: `${name}: a URL da API precisa ser https`,
    });
  }
  const keyEnv = apiKey ? keyEnvironment(apiKey, rules) : "unknown";
  const urlEnv = parsed ? urlEnvironment(parsed.host, rules) : "unknown";

  if (input.production) {
    if (!apiKey) {
      issues.push({ field: "apiKey", code: "missing", message: `${name}: chave da API ausente` });
    } else if (keyEnv !== "production") {
      issues.push({
        field: "apiKey",
        code: "not_production_key",
        message: `${name}: em produção a chave precisa ser a de produção`,
      });
    }
    if (!baseUrl) {
      issues.push({ field: "baseUrl", code: "missing", message: `${name}: URL da API ausente` });
    } else if (parsed && urlEnv !== "production") {
      issues.push({
        field: "baseUrl",
        code: "not_production_url",
        message: `${name}: em produção a URL precisa ser a de produção (${rules.productionHosts.join(", ")})`,
      });
    }
    if (!token) {
      issues.push({
        field: "webhookToken",
        code: "missing",
        message: `${name}: token do webhook ausente`,
      });
    } else if (token.length < minToken) {
      issues.push({
        field: "webhookToken",
        code: "short_webhook_token",
        message: `${name}: o token do webhook precisa ter ${minToken} caracteres ou mais`,
      });
    }
  } else if (keyEnv !== "unknown" && urlEnv !== "unknown" && keyEnv !== urlEnv) {
    issues.push({
      field: "apiKey",
      code: "key_url_mismatch",
      message: `${name}: chave de ${keyEnv === "production" ? "produção" : "sandbox"} com URL de ${urlEnv === "production" ? "produção" : "sandbox"}`,
    });
  }

  return issues.length === 0 ? ok(undefined) : err(issues);
}
