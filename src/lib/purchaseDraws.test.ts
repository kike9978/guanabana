import { describe, expect, test } from 'bun:test'
import type { Account, CreditCard, RecurringItem, SavingsBucket, Settings } from '../db/types'
import type { MoneyData } from '../db/useMoneyData'
import { projectedAvailable, projectPurchase } from './projection'

const base = { updated_at: '2026-09-01T00:00:00.000Z' }
const bank: Account = { ...base, uuid: 'bbva', name: 'BBVA', type: 'checking', currency: 'MXN', current_balance: 10000, balance_date: '2026-09-01' }
const ahorro: Account = { ...base, uuid: 'cetes', name: 'Cetes', type: 'savings', currency: 'MXN', current_balance: 4000, balance_date: '2026-09-01' }
const card: CreditCard = { ...base, uuid: 'tdc', name: 'TDC', limit: 50000, current_balance: 0, statement_day: 10, due_day: 25, payment_strategy: 'full' }
const item = (uuid: string, type: RecurringItem['type'], due_day: number, amount: number): RecurringItem => ({
  ...base,
  uuid,
  name: uuid,
  type,
  amount,
  due_day,
  account_id: 'bbva',
  category_id: null,
  start_date: '2026-01-01',
  active: true,
})
const bucket = (uuid: string, initial: number, account_id: string | null = null): SavingsBucket => ({
  ...base,
  uuid,
  name: uuid,
  rule_type: 'custom',
  target: null,
  account_id,
  initial_balance: initial,
})

function data(extra: Partial<MoneyData> = {}): MoneyData {
  return {
    loaded: true,
    lines: [],
    items: [],
    places: [],
    fxTrips: [],
    accounts: [bank, ahorro],
    cards: [card],
    categories: [],
    transactions: [],
    recurring: [item('q1', 'income', 15, 20000), item('q2', 'income', 30, 20000), item('rent', 'bill', 1, 8000)],
    overrides: [],
    loans: [],
    installments: [],
    buckets: [bucket('Viajes', 9000)],
    savingsRules: [],
    bucketMoves: [],
    budgets: [],
    settings: { buffer_mxn: 1000 } as Settings,
    ...extra,
  }
}

const today = new Date(2026, 8, 29, 12)
const input = { date: '2026-10-05', cardId: null, incomeFactor: 1, extraExpenses: 0 }

describe('¿Puedo comprarlo? with apartados', () => {
  test('an apartado that covers the whole purchase leaves Disponible real as it was', () => {
    const result = projectPurchase(data(), today, { ...input, amount: 5000, draws: [{ bucket_id: 'Viajes', amount: 5000 }] })
    expect(result.covered).toBe(5000)
    expect(result.after).toBe(result.before)
    for (const point of result.checkpoints) expect(point.available).toBe(projectedAvailable(data(), today, point.date))
  })

  test('a draw is capped by what the apartado has today, and the rest comes from Disponible real', () => {
    const result = projectPurchase(data(), today, { ...input, amount: 15000, draws: [{ bucket_id: 'Viajes', amount: 12000 }] })
    expect(result.draws[0]).toMatchObject({ requested: 12000, granted: 9000, balance: 9000 })
    expect(result.after).toBe(result.before - 6000)
  })

  test('draws never cover more than the purchase, even across apartados', () => {
    const withTwo = data({ buckets: [bucket('Viajes', 9000), bucket('Regalos', 3000)] })
    const result = projectPurchase(withTwo, today, {
      ...input,
      amount: 10000,
      draws: [
        { bucket_id: 'Viajes', amount: 9000 },
        { bucket_id: 'Regalos', amount: 3000 },
      ],
    })
    expect(result.draws.map((d) => d.granted)).toEqual([9000, 1000])
    expect(result.covered).toBe(10000)
  })

  test('an apartado in an Ahorro account gives no more than that account holds', () => {
    const inCetes = data({ buckets: [bucket('Viajes', 9000, 'cetes')] })
    const result = projectPurchase(inCetes, today, { ...input, amount: 9000, draws: [{ bucket_id: 'Viajes', amount: 9000 }] })
    expect(result.draws[0]).toMatchObject({ granted: 4000, balance: 4000 })
    expect(result.after).toBe(result.before - 5000)
  })

  test('with a card and MSI, the apartado covers each charge as it posts', () => {
    const msi = { ...input, cardId: 'tdc', msiMonths: 3, amount: 9000 }
    const covered = projectPurchase(data(), today, { ...msi, draws: [{ bucket_id: 'Viajes', amount: 9000 }] })
    for (const point of covered.checkpoints) expect(point.available).toBe(projectedAvailable(data(), today, point.date))
    expect(covered.card?.nextPaymentRise).toBe(3000)

    const half = projectPurchase(data(), today, { ...msi, draws: [{ bucket_id: 'Viajes', amount: 4500 }] })
    const last = half.checkpoints[half.checkpoints.length - 1]
    expect(last.available).toBe(projectedAvailable(data(), today, last.date) - 4500)
  })

  test('an archived apartado or a zero draw changes nothing', () => {
    const archived = data({ buckets: [{ ...bucket('Viajes', 9000), archived: true }] })
    const plain = projectPurchase(archived, today, { ...input, amount: 5000 })
    expect(projectPurchase(archived, today, { ...input, amount: 5000, draws: [{ bucket_id: 'Viajes', amount: 5000 }] }).after).toBe(plain.after)
    expect(projectPurchase(data(), today, { ...input, amount: 5000, draws: [{ bucket_id: 'Viajes', amount: 0 }] }).draws).toEqual([])
  })
})
