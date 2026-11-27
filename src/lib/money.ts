/**
 * Rounds to centavos, half away from zero. Binary floats store 1.005 as 1.00499…, so a plain
 * `Math.round(value * 100) / 100` gives 1.00; nudging by one epsilon recovers the decimal the user typed.
 */
export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return value
  const cents = Math.round(Math.abs(value) * 100 * (1 + Number.EPSILON))
  return (Math.sign(value) * cents) / 100 || 0
}

/** Sum of amounts, rounded once at the end so float error can't build up across many rows. */
export function sumMoney(values: Iterable<number>): number {
  let cents = 0
  for (const value of values) cents += Math.round(value * 100 * (1 + Math.sign(value) * Number.EPSILON))
  return cents / 100
}
