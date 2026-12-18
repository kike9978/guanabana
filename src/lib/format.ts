import type { CurrencyCode } from '../db/types'
import { toPesos, type Cents } from './money'

export type Currency = CurrencyCode

const LOCALE = 'es-MX'

const amountFormat = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const dateFormat = new Intl.DateTimeFormat(LOCALE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

const monthFormat = new Intl.DateTimeFormat(LOCALE, {
  month: 'long',
  year: 'numeric',
})

const timeFormat = new Intl.DateTimeFormat(LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** Centavos shown as es-MX pesos: 123450 → "1,234.50". */
export function formatAmount(amount: Cents): string {
  return amountFormat.format(toPesos(amount))
}

export function formatMoney(amount: Cents, currency: Currency): string {
  return `${formatAmount(amount)} ${currency}`
}

/** Centavos as short pesos for tight cells: 1250000 → "12.5k". */
export function formatCompact(amount: Cents): string {
  const abs = Math.abs(toPesos(amount))
  const sign = amount < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)}k`
  return `${sign}${Math.round(abs)}`
}

export function formatDate(date: Date): string {
  return dateFormat.format(date)
}

export function formatMonth(date: Date): string {
  return monthFormat.format(date)
}

export function formatTime(date: Date): string {
  return timeFormat.format(date)
}
