/**
 * Every amount is an integer number of centavos: stored, computed, and compared that way. Pesos only appear where a
 * person types or reads an amount (`parseMoney`, `moneyInput`, `formatMoney`) and where a model sends JSON (`asCents`).
 * Integers add and compare exactly, so 0.1 + 0.2 never shows up as 0.30000000000000004.
 */
export type Cents = number

export const CENTS_PER_PESO = 100

/**
 * Rounds a computed amount (an interest, a share, a split) to whole centavos, half away from zero. The epsilon nudge
 * keeps a float like 100.49999999999999 — which was 100.5 before binary rounding — from rounding down.
 */
export function roundMoney(value: number): Cents {
  if (!Number.isFinite(value)) return value
  return Math.sign(value) * Math.round(Math.abs(value) * (1 + Number.EPSILON)) || 0
}

export function sumMoney(values: Iterable<Cents>): Cents {
  let total = 0
  for (const value of values) total += value
  return roundMoney(total)
}

/** Pesos as typed or sent by a model (1234.5) to centavos (123450). */
export function toCents(pesos: number): Cents {
  return roundMoney(pesos * CENTS_PER_PESO)
}

/** Centavos to pesos, for display and for anything that leaves the app as pesos. */
export function toPesos(cents: Cents): number {
  return cents / CENTS_PER_PESO
}
