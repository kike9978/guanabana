export function pickValid<T extends string>(chosen: T | null, options: readonly { value: T }[]): T | undefined {
  if (chosen !== null && options.some((option) => option.value === chosen)) return chosen
  return options[0]?.value
}

/** Movements change balances the day they are saved, so a future date would move money early. */
export const FUTURE_DATE = 'La fecha no puede ser futura. Lo que viene se programa en Pagos programados, o como deseo en Planear.'
