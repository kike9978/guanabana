import { toCents, toPesos, type Cents } from './money'

/** Commas only as thousands separators (1,234.50), so a decimal comma like "12,50" is refused, not read as 1250. */
const AMOUNT = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/

/** A typed decimal with up to two places (also used for percentages). For money, use `parseMoney`. */
export function parseAmount(input: string): number | null {
  const cleaned = input.replace(/[\s$]|MXN/gi, '')
  if (!AMOUNT.test(cleaned)) return null
  return Number(cleaned.replaceAll(',', ''))
}

export function parseDay(input: string): number | null {
  const value = Number(input)
  return Number.isInteger(value) && value >= 1 && value <= 31 ? value : null
}

/** A typed peso amount ("1,234.50") as centavos (123450). */
export function parseMoney(input: string): Cents | null {
  const pesos = parseAmount(input)
  return pesos === null ? null : toCents(pesos)
}

/** Centavos as the text an amount field starts with: 120000 → "1200", 123450 → "1234.50". No grouping, so it parses back. */
export function moneyInput(cents: Cents): string {
  const pesos = toPesos(cents)
  return Number.isInteger(pesos) ? String(pesos) : pesos.toFixed(2)
}
