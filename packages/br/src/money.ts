/**
 * Dinheiro em BRL como INTEIRO de centavos (minor units). Nunca float.
 * Ver docs/dinheiro.md. Internamente usa bigint, então não perde precisão em somas grandes.
 */

type IntLike = number | bigint;

function toBigInt(value: IntLike, what: string): bigint {
  if (typeof value === "bigint") return value;
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${what} precisa ser inteiro seguro, recebeu ${value}`);
  }
  return BigInt(value);
}

function abs(n: bigint): bigint {
  return n < 0n ? -n : n;
}

/** Divisão inteira arredondando meio para longe do zero (half away from zero). */
function divRound(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError("divisão por zero");
  const negative = numerator < 0n !== denominator < 0n;
  const n = abs(numerator);
  const d = abs(denominator);
  const q = (2n * n + d) / (2n * d);
  return negative ? -q : q;
}

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export class Money {
  readonly #cents: bigint;

  private constructor(cents: bigint) {
    this.#cents = cents;
  }

  /** Zero reais. */
  static zero(): Money {
    return new Money(0n);
  }

  /** A partir de centavos inteiros (do banco, de Stripe etc.). */
  static fromCents(cents: IntLike): Money {
    return new Money(toBigInt(cents, "centavos"));
  }

  /** A partir de reais inteiros: `fromReais(10)` = R$ 10,00. */
  static fromReais(reais: IntLike): Money {
    return new Money(toBigInt(reais, "reais") * 100n);
  }

  /**
   * A partir de string decimal com ponto, como as APIs de gateway devolvem ("147.00", "0.5").
   * Rejeita mais de 2 casas decimais significativas, vírgula, milhar e notação científica.
   */
  static fromDecimalString(text: string): Money {
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
    if (!m) throw new RangeError(`valor decimal inválido: "${text}"`);
    const sign = m[1] as string;
    const whole = m[2] as string;
    let frac = (m[3] ?? "").replace(/0+$/, "");
    if (frac.length > 2) throw new RangeError(`mais de 2 casas decimais: "${text}"`);
    frac = frac.padEnd(2, "0");
    const cents = BigInt(whole) * 100n + BigInt(frac);
    return new Money(sign === "-" ? -cents : cents);
  }

  /**
   * A partir de `number` em reais vindo de um gateway que usa decimal (ex.: Asaas, `24.9`).
   * Só serve para a borda: converte para centavos e rejeita valor com mais de 2 casas.
   */
  static fromGatewayNumber(reais: number): Money {
    if (!Number.isFinite(reais)) throw new RangeError(`valor não finito: ${reais}`);
    const scaled = reais * 100;
    const cents = Math.round(scaled);
    if (Math.abs(scaled - cents) > 1e-6) {
      throw new RangeError(`valor com mais de 2 casas decimais: ${reais}`);
    }
    return new Money(toBigInt(cents, "centavos"));
  }

  /**
   * Lê texto pt-BR: `R$ 1.234,56`, `1234,56`, `10`, `-R$ 5,00`. Devolve `null` se não for um valor.
   * Sem vírgula, o texto é lido como reais inteiros (`1.234` = R$ 1.234,00).
   */
  static parseBRL(text: string): Money | null {
    let s = text.replace(/[\s ]/g, "");
    let negative = false;
    if (s.startsWith("-")) {
      negative = true;
      s = s.slice(1);
    }
    if (s.toUpperCase().startsWith("R$")) s = s.slice(2);
    if (s.startsWith("-")) {
      if (negative) return null;
      negative = true;
      s = s.slice(1);
    }
    if (!/^(\d{1,3}(\.\d{3})*|\d+)(,\d{1,2})?$/.test(s)) return null;
    const [intPart = "", frac = ""] = s.split(",");
    const cents = BigInt(intPart.replace(/\./g, "")) * 100n + BigInt(frac.padEnd(2, "0") || "0");
    return new Money(negative ? -cents : cents);
  }

  /** Soma uma lista (vazia = zero). */
  static sum(items: readonly Money[]): Money {
    let total = 0n;
    for (const m of items) total += m.#cents;
    return new Money(total);
  }

  /** Centavos como bigint (sempre exato). */
  toBigInt(): bigint {
    return this.#cents;
  }

  /** Centavos como number. Lança se passar de 2^53 - 1. */
  toNumber(): number {
    const n = Number(this.#cents);
    if (!Number.isSafeInteger(n))
      throw new RangeError("valor grande demais para number; use toBigInt()");
    return n;
  }

  /** String decimal com ponto e 2 casas, para APIs de gateway: `"147.00"`, `"-0.05"`. */
  toDecimalString(): string {
    const negative = this.#cents < 0n;
    const a = abs(this.#cents);
    const whole = a / 100n;
    const frac = (a % 100n).toString().padStart(2, "0");
    return `${negative ? "-" : ""}${whole}.${frac}`;
  }

  /** `number` em reais para gateway que exige decimal (Asaas `value: 24.9`). Só na borda. */
  toGatewayNumber(): number {
    return Number(this.toDecimalString());
  }

  /** `R$ 1.234,56` (pt-BR, determinístico, sem depender de ICU). Negativo: `-R$ 1,00`. */
  format(options: { symbol?: boolean } = {}): string {
    const negative = this.#cents < 0n;
    const a = abs(this.#cents);
    const body = `${group((a / 100n).toString())},${(a % 100n).toString().padStart(2, "0")}`;
    const text = options.symbol === false ? body : `R$ ${body}`;
    return negative ? `-${text}` : text;
  }

  toString(): string {
    return this.format();
  }

  /** Serializa como centavos (number). Para bigint fora do range seguro, lança. */
  toJSON(): number {
    return this.toNumber();
  }

  add(other: Money): Money {
    return new Money(this.#cents + other.#cents);
  }

  subtract(other: Money): Money {
    return new Money(this.#cents - other.#cents);
  }

  negate(): Money {
    return new Money(-this.#cents);
  }

  abs(): Money {
    return new Money(abs(this.#cents));
  }

  /** Multiplica por quantidade inteira (itens). */
  multiply(quantity: IntLike): Money {
    return new Money(this.#cents * toBigInt(quantity, "quantidade"));
  }

  /**
   * Aplica pontos-base (1 bps = 0,01%): `applyBps(250)` = 2,5%. Arredonda meio para longe do zero.
   * Atenção: o resultado arredondado não "fecha" com o resto; para repartir use `allocate`.
   */
  applyBps(bps: IntLike): Money {
    return new Money(divRound(this.#cents * toBigInt(bps, "bps"), 10_000n));
  }

  /**
   * Reparte o valor proporcionalmente aos pesos SEM perder nem criar centavo:
   * a soma das partes é sempre igual ao total. Maior resto primeiro; empate vai para o menor índice.
   * Pesos são inteiros >= 0 com soma > 0. Total negativo funciona (as partes ficam negativas).
   */
  allocate(weights: readonly IntLike[]): Money[] {
    if (weights.length === 0) throw new RangeError("allocate precisa de ao menos um peso");
    const w = weights.map((x) => toBigInt(x, "peso"));
    if (w.some((x) => x < 0n)) throw new RangeError("peso negativo");
    const totalWeight = w.reduce((a, b) => a + b, 0n);
    if (totalWeight === 0n) throw new RangeError("a soma dos pesos precisa ser maior que zero");

    const negative = this.#cents < 0n;
    const total = abs(this.#cents);
    const shares = w.map((x) => (total * x) / totalWeight);
    const remainders = w.map((x) => (total * x) % totalWeight);
    let left = total - shares.reduce((a, b) => a + b, 0n);

    const order = w
      .map((_, i) => i)
      .sort((a, b) => {
        const ra = remainders[a] as bigint;
        const rb = remainders[b] as bigint;
        if (ra !== rb) return ra > rb ? -1 : 1;
        return a - b;
      });
    for (const i of order) {
      if (left === 0n) break;
      if ((w[i] as bigint) === 0n) continue; // peso zero nunca recebe sobra
      shares[i] = (shares[i] as bigint) + 1n;
      left -= 1n;
    }
    return shares.map((s) => new Money(negative ? -s : s));
  }

  /** Divide em `parts` partes iguais; as sobras de centavo vão para as primeiras. R$ 10,00 / 3 = 3,34 + 3,33 + 3,33. */
  split(parts: number): Money[] {
    if (!Number.isSafeInteger(parts) || parts < 1)
      throw new RangeError("parts precisa ser inteiro >= 1");
    return this.allocate(Array.from({ length: parts }, () => 1));
  }

  isZero(): boolean {
    return this.#cents === 0n;
  }

  isNegative(): boolean {
    return this.#cents < 0n;
  }

  equals(other: Money): boolean {
    return this.#cents === other.#cents;
  }

  /** -1, 0 ou 1. */
  compare(other: Money): -1 | 0 | 1 {
    if (this.#cents === other.#cents) return 0;
    return this.#cents < other.#cents ? -1 : 1;
  }
}

/** Atalho: `formatBRL(14700)` = `R$ 147,00`. Recebe centavos inteiros. */
export function formatBRL(cents: IntLike): string {
  return Money.fromCents(cents).format();
}

/** Atalho: `parseBRL("R$ 1,50")` = `150` (centavos), ou `null`. */
export function parseBRL(text: string): number | null {
  const m = Money.parseBRL(text);
  return m ? m.toNumber() : null;
}
