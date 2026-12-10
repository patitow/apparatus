import {
  type GatewayEnvInput,
  type GatewayEnvIssue,
  type GatewayEnvRules,
  type Result,
  validateGatewayEnv,
} from "@patitow/payments";

export const ASAAS_PRODUCTION_URL = "https://api.asaas.com/v3";
export const ASAAS_SANDBOX_URL = "https://api-sandbox.asaas.com/v3";

/** Prefixos de chave e hosts públicos do Asaas (documentação oficial). */
export const asaasEnvRules: GatewayEnvRules = {
  provider: "asaas",
  productionKeyPrefixes: ["$aact_prod_"],
  sandboxKeyPrefixes: ["$aact_hmlg_"],
  productionHosts: ["api.asaas.com"],
  sandboxHosts: ["api-sandbox.asaas.com", "sandbox.asaas.com"],
  minWebhookTokenLength: 32,
};

/** Atalho: `validateGatewayEnv(input, asaasEnvRules)`. Função pura; não lê `process.env`. */
export function validateAsaasEnv(input: GatewayEnvInput): Result<void, GatewayEnvIssue[]> {
  return validateGatewayEnv(input, asaasEnvRules);
}
