/**
 * Checagens puras para a entrada do webhook. Sem `node:crypto`: roda em qualquer runtime.
 */

const encoder = new TextEncoder();

/**
 * Compara dois segredos em tempo constante em relação ao conteúdo. `===` para no primeiro byte
 * diferente e vaza, pelo tempo de resposta, quanto do token o atacante acertou.
 * O laço sempre percorre o tamanho do valor esperado; tamanho diferente dá `false`.
 * Valor vazio (de qualquer lado) nunca confere: segredo não configurado = fechado.
 */
export function constantTimeEqual(
  received: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (typeof received !== "string" || typeof expected !== "string") return false;
  if (received.length === 0 || expected.length === 0) return false;
  const a = encoder.encode(received);
  const b = encoder.encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] as number);
  }
  return diff === 0;
}

/** Primeiro valor de um cabeçalho (`string | string[]` do Node, ou `null` do `Headers`). */
export function headerValue(value: string | readonly string[] | null | undefined): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

/** Tira o prefixo IPv4-mapeado (`::ffff:1.2.3.4`) que o Node usa em sockets dual-stack. */
export function normalizeIp(ip: string): string {
  const trimmed = ip.trim().toLowerCase();
  return trimmed.startsWith("::ffff:") && trimmed.includes(".") ? trimmed.slice(7) : trimmed;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function matchesEntry(candidate: string, entry: string): boolean {
  const normalized = normalizeIp(entry);
  const slash = normalized.indexOf("/");
  if (slash === -1) return normalized === candidate;
  // CIDR só para IPv4 (o caso dos provedores brasileiros). IPv6 compara exato.
  const base = ipv4ToInt(normalized.slice(0, slash));
  const bits = Number(normalized.slice(slash + 1));
  const ip = ipv4ToInt(candidate);
  if (base === null || ip === null || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    return false;
  }
  if (bits === 0) return true;
  const size = 2 ** (32 - bits);
  return Math.floor(ip / size) === Math.floor(base / size);
}

/**
 * Confere o IP de origem contra uma lista (IPs exatos ou CIDR IPv4).
 * Lista vazia = checagem desligada (devolve `true`): o IP é só uma camada extra; a autenticação
 * do webhook é o token. Atenção: `ip` precisa ser o IP real do cliente, calculado com proxies
 * confiáveis, nunca o primeiro item de `X-Forwarded-For` sem validação.
 */
export function isSourceIpAllowed(
  ip: string | null | undefined,
  allowlist: readonly string[],
): boolean {
  if (allowlist.length === 0) return true;
  if (typeof ip !== "string" || ip.trim() === "") return false;
  const candidate = normalizeIp(ip);
  return allowlist.some((entry) => matchesEntry(candidate, entry));
}
