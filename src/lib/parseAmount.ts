/** Commas only as thousands separators (1,234.50), so a decimal comma like "12,50" is refused, not read as 1250. */
const AMOUNT = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/

export function parseAmount(input: string): number | null {
  const cleaned = input.replace(/[\s$]|MXN/gi, '')
  if (!AMOUNT.test(cleaned)) return null
  return Number(cleaned.replaceAll(',', ''))
}

export function parseDay(input: string): number | null {
  const value = Number(input)
  return Number.isInteger(value) && value >= 1 && value <= 31 ? value : null
}
