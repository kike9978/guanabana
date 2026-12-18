import type { Account, Transaction } from '../db/types'
import { isMxn } from './fx'

export interface BalanceEffect {
  store: 'accounts' | 'credit_cards'
  uuid: string
  delta: number
}

/** Spending is `expense` rows, minus money handed over as a loan: that is a receivable, not a purchase. */
export function isSpending(tx: Transaction): boolean {
  return tx.type === 'expense' && !tx.loan_id
}

function required(id: string | null, field: string): string {
  if (!id) throw new Error(`Transaction is missing ${field}`)
  return id
}

/**
 * Ledger delta for each balance. `amount` is always in the currency of the account or card it touches.
 * Card debt and MXN accounts stay in MXN; a foreign cash account moves in that currency's minor units.
 */
export function balanceEffects(tx: Transaction, accounts: Account[] = []): BalanceEffect[] {
  switch (tx.type) {
    case 'expense':
      return tx.cc_id
        ? [{ store: 'credit_cards', uuid: tx.cc_id, delta: tx.amount }]
        : [{ store: 'accounts', uuid: required(tx.account_id, 'account_id'), delta: -tx.amount }]
    case 'income':
      return [{ store: 'accounts', uuid: required(tx.account_id, 'account_id'), delta: tx.amount }]
    case 'transfer': {
      const fromId = required(tx.account_id, 'account_id')
      const toId = required(tx.to_account_id, 'to_account_id')
      if (accounts.length > 0) {
        const from = accounts.find((a) => a.uuid === fromId)
        const to = accounts.find((a) => a.uuid === toId)
        if (from && to && from.currency !== to.currency) {
          throw new Error('Transfer currencies must match')
        }
      }
      return [
        { store: 'accounts', uuid: fromId, delta: -tx.amount },
        { store: 'accounts', uuid: toId, delta: tx.amount },
      ]
    }
    case 'cc_payment':
      return [
        { store: 'accounts', uuid: required(tx.account_id, 'account_id'), delta: -tx.amount },
        { store: 'credit_cards', uuid: required(tx.cc_id, 'cc_id'), delta: -tx.amount },
      ]
    case 'adjustment':
      return tx.cc_id
        ? [{ store: 'credit_cards', uuid: tx.cc_id, delta: tx.amount }]
        : [{ store: 'accounts', uuid: required(tx.account_id, 'account_id'), delta: tx.amount }]
  }
}

/** Card payments and bank transfers stay in MXN; foreign cash never pays a card from this form path. */
export function assertMxnPaymentAccount(account: Account | undefined): void {
  if (account && !isMxn(account.currency)) throw new Error('Foreign cash cannot pay a card or receive MXN income')
}
