import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { buildBackup, restoreBackup, validateBackup } from './backup'
import { closeDb, getAll, STORES } from './db'
import { pesosToCents } from './moneyFields'
import type { Account, CreditCard, PlanItem, SavingsBucket, Settings, Transaction, TransactionLine } from './types'

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}

beforeEach(async () => {
  await closeDb()
  await deleteDatabase('guanabana')
  await deleteDatabase('guanabana-safety')
})
afterEach(closeDb)

const stamp = '2026-01-01T00:00:00Z'
const pesoAccount = { uuid: 'bank', updated_at: stamp, name: 'Banco', type: 'checking', currency: 'MXN', current_balance: 1234.56, opening_balance: 1000, balance_date: '2026-01-01' }
const pesoCard = { uuid: 'tdc', updated_at: stamp, name: 'TDC', limit: 50000, current_balance: 0.29, statement_balance: null, statement_day: 1, due_day: 20, payment_strategy: 'full' }
const pesoExpense = {
  uuid: 'tx', updated_at: stamp, date: '2026-01-02', type: 'expense', amount: 82.5, currency: 'MXN', account_id: 'bank', to_account_id: null,
  cc_id: null, category_id: null, place_id: null, payment_method: 'bank', notes: '', source: 'manual',
}
const pesoLine = { uuid: 'line', updated_at: stamp, transaction_id: 'tx', item_id: 'milk', place_id: null, date: '2026-01-02', qty: 500, unit: 'ml', unit_price: 0.0583, line_total: 29.15, currency: 'MXN' }
const pesoBucket = { uuid: 'trip', updated_at: stamp, name: 'Viaje', rule_type: 'custom', target: 15000, account_id: null, income_share: { income: 'second', amount: 750.5 } }
const pesoWish = { uuid: 'wish', updated_at: stamp, name: 'Laptop', amount: 20000, target_date: null, enabled: true, sort_order: 0, payment_method: 'bank', card_id: null, msi_months: null, category_id: null, bucket_draws: [{ bucket_id: 'trip', amount: 3000.25 }], status: 'planned', tx_id: null, notes: '', source: 'manual' }
const pesoSettings = { uuid: 'settings', updated_at: stamp, buffer_mxn: 1500, first_income_rule: { target_bucket: 'emergency' }, second_income_rule: { retirement_pct: 0.2, travel_mxn: 5000 } }

describe('pesos to centavos', () => {
  test('converts top-level, nested, and listed amounts and leaves the rest alone', () => {
    expect(pesosToCents('accounts', pesoAccount)).toMatchObject({ current_balance: 123456, opening_balance: 100000, balance_date: '2026-01-01' })
    expect(pesosToCents('credit_cards', pesoCard)).toMatchObject({ limit: 5_000_000, current_balance: 29, statement_balance: null, due_day: 20 })
    expect(pesosToCents('savings_buckets', pesoBucket).income_share).toEqual({ income: 'second', amount: 75050 })
    expect(pesosToCents('plan_items', pesoWish).bucket_draws).toEqual([{ bucket_id: 'trip', amount: 300025 }])
    expect(pesosToCents('settings', pesoSettings).second_income_rule).toEqual({ retirement_pct: 0.2, travel_mxn: 500000 })
    expect(
      pesosToCents('savings_rules', {
        uuid: 'rule',
        updated_at: stamp,
        name: 'Viajes',
        enabled: true,
        sort_order: 2,
        bucket_id: 'trip',
        system_key: 'travel',
        trigger: { type: 'main_income', slot: 'second' },
        action: { type: 'fixed_capped', amount: 5000, cap: 'income_after_prior' },
      }).action,
    ).toEqual({ type: 'fixed_capped', amount: 500000, cap: 'income_after_prior' })
  })

  test('a unit price keeps fractions of a centavo; a total does not', () => {
    expect(pesosToCents('transaction_lines', pesoLine)).toMatchObject({ unit_price: 5.83, line_total: 2915, qty: 500 })
  })

  test('the input row is not changed', () => {
    pesosToCents('accounts', pesoAccount)
    expect(pesoAccount.current_balance).toBe(1234.56)
  })
})

describe('database upgrade', () => {
  test('a v6 database in pesos opens as v7 in centavos', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('guanabana', 6)
      request.onupgradeneeded = () => {
        for (const name of STORES) request.result.createObjectStore(name, { keyPath: 'uuid' }).createIndex('updated_at', 'updated_at')
        const tx = request.transaction!
        tx.objectStore('accounts').put(pesoAccount)
        tx.objectStore('credit_cards').put(pesoCard)
        tx.objectStore('transactions').put(pesoExpense)
        tx.objectStore('transaction_lines').put(pesoLine)
        tx.objectStore('savings_buckets').put(pesoBucket)
        tx.objectStore('plan_items').put(pesoWish)
        tx.objectStore('settings').put(pesoSettings)
      }
      request.onsuccess = () => {
        request.result.close()
        resolve()
      }
      request.onerror = () => reject(request.error)
    })

    expect((await getAll<Account>('accounts'))[0]).toMatchObject({ current_balance: 123456, opening_balance: 100000 })
    expect((await getAll<CreditCard>('credit_cards'))[0]).toMatchObject({ limit: 5_000_000, current_balance: 29 })
    expect((await getAll<Transaction>('transactions'))[0].amount).toBe(8250)
    expect((await getAll<TransactionLine>('transaction_lines'))[0]).toMatchObject({ unit_price: 5.83, line_total: 2915 })
    expect((await getAll<SavingsBucket>('savings_buckets'))[0]).toMatchObject({ target: 1_500_000, income_share: { amount: 75050 } })
    expect((await getAll<PlanItem>('plan_items'))[0].bucket_draws[0].amount).toBe(300025)
    expect((await getAll<Settings>('settings'))[0]).toMatchObject({ buffer_mxn: 150000, second_income_rule: { travel_mxn: 500000 } })
  })
})

describe('backups', () => {
  const pesoBackup = {
    app: 'guanabana',
    format: 1,
    exported_at: stamp,
    stores: { accounts: [pesoAccount], credit_cards: [pesoCard], transactions: [pesoExpense], settings: [pesoSettings] },
  }

  test('a format 1 backup in pesos restores in centavos', async () => {
    await restoreBackup(validateBackup(pesoBackup))
    expect((await getAll<Account>('accounts'))[0].current_balance).toBe(123456)
    expect((await getAll<Transaction>('transactions'))[0].amount).toBe(8250)
    expect((await buildBackup()).format).toBe(2)
  })

  test('validating twice never converts twice', () => {
    const once = validateBackup(pesoBackup)
    expect(validateBackup(once).stores.accounts?.[0]).toMatchObject({ current_balance: 123456 })
  })

  test('a format 2 backup with fractions of a centavo is refused', () => {
    const broken = { ...pesoBackup, format: 2, stores: { accounts: [pesoAccount] } }
    expect(() => validateBackup(broken)).toThrow(/fracciones de centavo/)
  })
})
