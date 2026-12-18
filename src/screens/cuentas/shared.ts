import { ACCOUNT_TYPE_LABEL, STRATEGY_LABEL } from '../../db/accounts'
import type { Account, AccountType, CreditCard, PaymentStrategy } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { formatMoney } from '../../lib/format'
import { msiPendingByCard } from '../../lib/msi'
import { computeRealAvailable } from '../../lib/realAvailable'

export type NewAccountType = Exclude<AccountType, 'unassigned'>
export type Selection = { kind: 'account'; uuid: string } | { kind: 'card'; uuid: string }
export type DossierMode = 'view' | 'edit' | 'reconcile' | 'cover'

export const ACCOUNT_TYPES: { value: NewAccountType; label: string }[] = [
  { value: 'checking', label: ACCOUNT_TYPE_LABEL.checking },
  { value: 'cash', label: ACCOUNT_TYPE_LABEL.cash },
  { value: 'savings', label: ACCOUNT_TYPE_LABEL.savings },
]

export const STRATEGIES = (Object.keys(STRATEGY_LABEL) as PaymentStrategy[]).map((value) => ({ value, label: STRATEGY_LABEL[value] }))

export const money = (value: number) => formatMoney(value, 'MXN')

export function realAvailableWith(data: MoneyData, target: Account | CreditCard, balance: number): number {
  const swap = <T extends { uuid: string; current_balance: number }>(records: T[]) =>
    records.map((record) => (record.uuid === target.uuid ? { ...record, current_balance: balance } : record))
  const cards = swap(data.cards)
  const today = new Date()
  return computeRealAvailable({
    accounts: swap(data.accounts),
    cards,
    buffer: 0,
    msiPending: msiPendingByCard(data.transactions, cards, today),
    trips: data.fxTrips,
    asOf: `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`,
  }).total
}
