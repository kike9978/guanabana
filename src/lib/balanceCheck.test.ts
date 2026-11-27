import { describe, expect, test } from 'bun:test'
import type { Account, CreditCard, Transaction } from '../db/types'
import { findBalanceDrift, inferredOpening, ledgerTotals } from './balanceCheck'

const account = (fields: Partial<Account>): Account => ({
  uuid: 'acc',
  updated_at: '',
  name: 'Banco',
  type: 'checking',
  currency: 'MXN',
  current_balance: 0,
  balance_date: '2026-01-01',
  ...fields,
})

const card = (fields: Partial<CreditCard>): CreditCard => ({
  uuid: 'card',
  updated_at: '',
  name: 'TDC',
  limit: 10000,
  current_balance: 0,
  statement_day: 1,
  due_day: 20,
  payment_strategy: 'full',
  ...fields,
})

const tx = (fields: Partial<Transaction>): Transaction => ({
  uuid: crypto.randomUUID(),
  updated_at: '',
  date: '2026-01-02',
  type: 'expense',
  amount: 0,
  currency: 'MXN',
  account_id: null,
  to_account_id: null,
  cc_id: null,
  category_id: null,
  place_id: null,
  payment_method: null,
  notes: '',
  source: 'manual',
  ...fields,
})

const movements = [
  tx({ type: 'income', amount: 1000, account_id: 'acc' }),
  tx({ type: 'expense', amount: 200.1, account_id: 'acc' }),
  tx({ type: 'expense', amount: 300, cc_id: 'card' }),
  tx({ type: 'cc_payment', amount: 100, account_id: 'acc', cc_id: 'card' }),
]

describe('balance check', () => {
  test('a balance that equals opening plus movements has no drift', () => {
    expect(findBalanceDrift([account({ opening_balance: 50, current_balance: 749.9 })], [card({ opening_balance: 0, current_balance: 200 })], movements)).toEqual([])
  })

  test('reports a balance that moved without a movement', () => {
    const drift = findBalanceDrift([account({ opening_balance: 50, current_balance: 949.9 })], [], movements)
    expect(drift).toEqual([{ store: 'accounts', uuid: 'acc', name: 'Banco', stored: 949.9, expected: 749.9 }])
  })

  test('rows without a baseline are not checked', () => {
    expect(findBalanceDrift([account({ current_balance: 1 })], [], movements)).toEqual([])
  })

  test('inferred opening reproduces the stored balance', () => {
    const totals = ledgerTotals(movements)
    expect(inferredOpening('accounts', account({ current_balance: 749.9 }), totals)).toBe(50)
    expect(inferredOpening('credit_cards', card({ current_balance: 200 }), totals)).toBe(0)
  })

  test('skips movements missing their account instead of throwing', () => {
    expect(() => ledgerTotals([tx({ type: 'income', amount: 5 })])).not.toThrow()
  })
})
