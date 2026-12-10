import { isValidCpf } from "./cpf.ts";

export type RedactOptions = {
  /** Corta o resultado neste tamanho (útil para gravar erro em coluna curta). */
  maxLength?: number;
};

/**
 * Limite duro de entrada, aplicado ANTES das expressões regulares, para o custo ficar limitado
 * (texto de erro vindo de fora pode ser enorme). Ao cortar, descarta também o último pedaço
 * (token) para nunca sobrar um e-mail ou número pela metade; o que passa do limite não é devolvido.
 */
export const MAX_REDACT_INPUT = 8192;

// Sem limite de tamanho no casamento (e-mail/número longo são mascarados por inteiro, sem cauda
// sobrando). O lookbehind faz o casamento só começar no início de um token, o que mantém o custo
// linear, e a entrada já é limitada acima.
const EMAIL = /(?<![^\s@<>()[\]",;:])[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[^\s@<>()[\]",;:]+/g;
// 14 caracteres de CNPJ, com ou sem pontuação (inclui o formato alfanumérico)
const CNPJ = /\b[0-9A-Za-z]{2}\.?[0-9A-Za-z]{3}\.?[0-9A-Za-z]{3}\/?[0-9A-Za-z]{4}-?\d{2}\b/g;
const CPF = /(?<![\d.])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\d])/g;
const PHONE = /(?<![\d])(?:\+?55[\s-]?)?\(?\d{2}\)?[\s-]?9?\d{4}[\s-]?\d{4}(?![\d])/g;
const LONG_NUMBER = /(?<!\d)\d[\d.\-\s]{4,}\d/g;

/**
 * Mascara dado pessoal em texto livre antes de logar ou gravar erro:
 * e-mail -> `[email]`, CNPJ -> `[cnpj]`, CPF -> `[cpf]`, telefone -> `[telefone]` e qualquer
 * outra sequência longa de dígitos (cartão, conta, protocolo) -> `[num]`.
 * Não é anonimização forte: é a última barreira, não a única. Prefira não logar o dado.
 */
export function redact(text: string, options: RedactOptions = {}): string {
  const bounded = boundInput(text);
  let out = bounded
    .replace(EMAIL, "[email]")
    .replace(CNPJ, (m) => (/\d/.test(m) && m.replace(/\D/g, "").length >= 2 ? "[cnpj]" : m))
    // 11 dígitos soltos podem ser CPF ou celular: só vira CPF se tiver pontuação ou dígitos verificadores certos
    .replace(CPF, (m) => (/[.-]/.test(m) || isValidCpf(m) ? "[cpf]" : m))
    .replace(PHONE, "[telefone]")
    .replace(LONG_NUMBER, "[num]")
    .replace(/\s+/g, " ")
    .trim();
  if (options.maxLength !== undefined && out.length > options.maxLength) {
    out = out.slice(0, options.maxLength);
  }
  return out;
}

/** Mensagem curta e sem dado pessoal para gravar/logar um erro: `Nome: mensagem`, até 200 caracteres. */
export function shortError(err: unknown, maxLength = 200): string {
  const name = err instanceof Error ? err.name : "Error";
  const message = err instanceof Error ? err.message : String(err);
  return redact(`${name}: ${message}`, { maxLength });
}

function boundInput(text: string): string {
  if (text.length <= MAX_REDACT_INPUT) return text;
  const head = text.slice(0, MAX_REDACT_INPUT);
  // Corta no último separador (espaço ou pontuação de JSON/URL) e descarta o token final, que pode
  // estar cortado ao meio (e-mail, número, CPF). Sem nenhum separador, não há como cortar com
  // segurança: devolve só o marcador.
  const cut = head.search(/[\s,;:"'(){}[\]<>][^\s,;:"'(){}[\]<>]*$/);
  return cut > 0 ? `${head.slice(0, cut)} [truncado]` : "[truncado]";
}
