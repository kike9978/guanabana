import type { Account, CurrencyCode, FxTrip, Transaction } from '../db/types'
import { roundMoney, type Cents } from './money'

/** Currencies a trip or foreign cash account can hold. MXN is home money, not a trip currency. */
export const TRIP_CURRENCIES: Exclude<CurrencyCode, 'MXN'>[] = [
  'USD',
  'EUR',
  'CAD',
  'GBP',
  'JPY',
  'COP',
  'CRC',
  'GTQ',
  'PEN',
  'CLP',
  'ARS',
  'BRL',
]

export const TRIP_CURRENCY_LABEL: Record<Exclude<CurrencyCode, 'MXN'>, string> = {
  USD: 'Dólar estadounidense',
  EUR: 'Euro',
  CAD: 'Dólar canadiense',
  GBP: 'Libra esterlina',
  JPY: 'Yen',
  COP: 'Peso colombiano',
  CRC: 'Colón costarricense',
  GTQ: 'Quetzal',
  PEN: 'Sol',
  CLP: 'Peso chileno',
  ARS: 'Peso argentino',
  BRL: 'Real brasileño',
}

export function isMxn(currency: CurrencyCode | null | undefined): boolean {
  return currency == null || currency === 'MXN'
}

export function isForeignCash(account: Pick<Account, 'type' | 'currency'>): boolean {
  return account.type === 'cash' && !isMxn(account.currency)
}

/** Account money that enters Disponible real without a trip rate (bank, MXN cash, opening). */
export function isHomeLiquid(account: Pick<Account, 'type' | 'currency'>): boolean {
  return account.type !== 'savings' && isMxn(account.currency)
}

/**
 * `rate_to_mxn` is MXN centavos per 1 unit of the foreign currency (17.20 MXN/USD → 1720).
 * Foreign amounts are stored in that currency's minor units the same way MXN uses centavos.
 */
export function toMxn(amount: Cents, rateToMxn: Cents): Cents {
  return roundMoney((amount * rateToMxn) / 100)
}

export function fromMxn(mxn: Cents, rateToMxn: Cents): Cents {
  if (rateToMxn === 0) return 0
  return roundMoney((mxn * 100) / rateToMxn)
}

/** A trip covers `date` when start ≤ date and (no end, or end ≥ date). */
export function tripCovers(trip: Pick<FxTrip, 'start_date' | 'end_date'>, date: string): boolean {
  if (date < trip.start_date) return false
  if (trip.end_date != null && date > trip.end_date) return false
  return true
}

/** Active (not archived) trips that cover the date, newest start first. */
export function tripsOn(trips: FxTrip[], date: string): FxTrip[] {
  return trips
    .filter((trip) => !trip.archived && tripCovers(trip, date))
    .sort((a, b) => b.start_date.localeCompare(a.start_date) || b.updated_at.localeCompare(a.updated_at))
}

export function tripForCurrency(trips: FxTrip[], date: string, currency: Exclude<CurrencyCode, 'MXN'>): FxTrip | undefined {
  return tripsOn(trips, date).find((trip) => trip.currency === currency)
}

/** Rate to convert an account's foreign cash: the trip that matches its currency on `date`, if any. */
export function rateForAccount(account: Pick<Account, 'currency'>, trips: FxTrip[], date: string): Cents | null {
  if (isMxn(account.currency)) return null
  const trip = tripForCurrency(trips, date, account.currency as Exclude<CurrencyCode, 'MXN'>)
  return trip?.rate_to_mxn ?? null
}

/** MXN estimate for a movement that may carry original foreign amount + rate. */
export function mxnAmount(tx: Pick<Transaction, 'amount' | 'original_amount' | 'fx_rate' | 'currency'>): Cents {
  if (tx.original_amount != null && tx.fx_rate != null) return tx.amount
  if (!isMxn(tx.currency) && tx.fx_rate != null) return toMxn(tx.amount, tx.fx_rate)
  return tx.amount
}
