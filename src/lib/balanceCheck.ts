import type { Account, CreditCard, Transaction } from '../db/types'
import { balanceEffects } from './ledger'
import { roundMoney } from './money'

export type BalanceStore = 'accounts' | 'credit_cards'

export interface BalanceDrift {
  store: BalanceStore
  uuid: string
  name: string
  /** What the row says now. */
  stored: number
  /** Opening balance plus every movement. */
  expected: number
}

const key = (store: BalanceStore, uuid: string) => `${store}:${uuid}`

/** Net effect of every movement on each account and card. Rows that can't be applied (missing ids) are skipped. */
export function ledgerTotals(transactions: Transaction[], accounts: Account[] = []): Map<string, number> {
  const totals = new Map<string, number>()
  for (const tx of transactions) {
    let effects
    try {
      effects = balanceEffects(tx, accounts)
    } catch {
      continue
    }
    for (const effect of effects) {
      const k = key(effect.store, effect.uuid)
      totals.set(k, (totals.get(k) ?? 0) + effect.delta)
    }
  }
  return totals
}

/** The opening balance that makes the stored balance agree with the ledger as it stands today. */
export function inferredOpening(store: BalanceStore, record: Account | CreditCard, totals: Map<string, number>): number {
  return roundMoney(record.current_balance - (totals.get(key(store, record.uuid)) ?? 0))
}

/** Accounts and cards whose stored balance no longer equals opening balance plus movements. */
export function findBalanceDrift(accounts: Account[], cards: CreditCard[], transactions: Transaction[]): BalanceDrift[] {
  const totals = ledgerTotals(transactions, accounts)
  const check = (store: BalanceStore, record: Account | CreditCard): BalanceDrift[] => {
    if (record.opening_balance === undefined) return []
    const expected = roundMoney(record.opening_balance + (totals.get(key(store, record.uuid)) ?? 0))
    const stored = roundMoney(record.current_balance)
    return expected === stored ? [] : [{ store, uuid: record.uuid, name: record.name, stored, expected }]
  }
  return [...accounts.flatMap((a) => check('accounts', a)), ...cards.flatMap((c) => check('credit_cards', c))]
}
