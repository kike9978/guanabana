import { describe, expect, test } from 'bun:test'
import { parseBackup, validateBackup } from './backup'

describe('parseBackup', () => {
  test('accepts a valid backup', () => {
    const text = JSON.stringify({ app: 'guanabana', format: 1, exported_at: '2026-11-27T00:00:00Z', stores: { accounts: [{ uuid: 'a', updated_at: 'x', current_balance: 0 }] } })
    expect(parseBackup(text).stores.accounts).toHaveLength(1)
  })

  test('rejects non-JSON, foreign files, and damaged stores', () => {
    expect(() => parseBackup('nope')).toThrow()
    expect(() => parseBackup(JSON.stringify({ app: 'other', format: 1, stores: {} }))).toThrow()
    expect(() => parseBackup(JSON.stringify({ app: 'guanabana', format: 1, stores: { accounts: [{}] } }))).toThrow()
  })

  test('accepts null optional FX fields and travel-mode stores', () => {
    const stamp = '2026-11-27T00:00:00Z'
    const backup = validateBackup({
      app: 'guanabana',
      format: 2,
      exported_at: stamp,
      stores: {
        accounts: [
          {
            uuid: 'bank',
            updated_at: stamp,
            name: 'Banco',
            type: 'checking',
            currency: 'MXN',
            current_balance: 1000,
            opening_balance: 1000,
            balance_date: '2026-01-01',
          },
        ],
        transactions: [
          {
            uuid: 'tx',
            updated_at: stamp,
            date: '2026-01-02',
            type: 'expense',
            amount: 100,
            currency: 'MXN',
            account_id: 'bank',
            to_account_id: null,
            cc_id: null,
            category_id: null,
            place_id: null,
            payment_method: 'bank',
            notes: '',
            source: 'manual',
            original_amount: null,
            fx_rate: null,
            fx_trip_id: null,
          },
        ],
        fx_trips: [
          {
            uuid: 'trip',
            updated_at: stamp,
            name: 'NYC',
            currency: 'USD',
            rate_to_mxn: 1720,
            start_date: '2026-01-01',
            end_date: null,
          },
        ],
        savings_rules: [
          {
            uuid: 'rule',
            updated_at: stamp,
            name: 'Viajes',
            enabled: true,
            sort_order: 2,
            bucket_id: 'bucket',
            system_key: 'travel',
            trigger: { type: 'main_income', slot: 'second' },
            action: { type: 'fixed_capped', amount: 500_000, cap: 'income_after_prior' },
          },
        ],
      },
    })
    expect(backup.stores.fx_trips).toHaveLength(1)
    expect(backup.stores.savings_rules).toHaveLength(1)
    expect(backup.stores.transactions?.[0]).toMatchObject({ original_amount: null, fx_rate: null })
  })
})
