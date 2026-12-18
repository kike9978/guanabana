import { describe, expect, test } from 'bun:test'
import type { Account, FxTrip } from '../db/types'
import { computeRealAvailable } from './realAvailable'
import { fromMxn, rateForAccount, toMxn, tripCovers, tripForCurrency, tripsOn } from './fx'

const base = { updated_at: '2026-12-01T00:00:00.000Z' }

function trip(fields: Partial<FxTrip> & Pick<FxTrip, 'uuid' | 'currency' | 'rate_to_mxn' | 'start_date'>): FxTrip {
  return { name: fields.uuid, end_date: null, archived: false, ...base, ...fields }
}

function cash(uuid: string, balance: number, currency: Account['currency'] = 'USD'): Account {
  return { ...base, uuid, name: uuid, type: 'cash', currency, current_balance: balance, balance_date: '2026-12-01' }
}

describe('fx conversion', () => {
  test('toMxn multiplies foreign minor units by rate (centavos per unit)', () => {
    // 100.00 USD × 17.20 MXN = 1,720.00 MXN
    expect(toMxn(10000, 1720)).toBe(172000)
  })

  test('fromMxn reverses the trip rate', () => {
    expect(fromMxn(172000, 1720)).toBe(10000)
  })

  test('tripCovers is inclusive on both ends', () => {
    const row = trip({ uuid: 't', currency: 'USD', rate_to_mxn: 1700, start_date: '2026-12-10', end_date: '2026-12-20' })
    expect(tripCovers(row, '2026-12-09')).toBe(false)
    expect(tripCovers(row, '2026-12-10')).toBe(true)
    expect(tripCovers(row, '2026-12-20')).toBe(true)
    expect(tripCovers(row, '2026-12-21')).toBe(false)
  })

  test('tripsOn skips archived and prefers the newest start', () => {
    const trips = [
      trip({ uuid: 'old', currency: 'USD', rate_to_mxn: 1600, start_date: '2026-11-01', end_date: '2026-12-31' }),
      trip({ uuid: 'new', currency: 'USD', rate_to_mxn: 1720, start_date: '2026-12-01', end_date: null }),
      trip({ uuid: 'gone', currency: 'USD', rate_to_mxn: 1500, start_date: '2026-12-01', archived: true }),
    ]
    expect(tripsOn(trips, '2026-12-15').map((t) => t.uuid)).toEqual(['new', 'old'])
    expect(tripForCurrency(trips, '2026-12-15', 'USD')?.uuid).toBe('new')
  })
})

describe('foreign cash in Disponible real', () => {
  test('converts foreign cash at the trip rate and marks the total as an estimate', () => {
    const trips = [trip({ uuid: 'nyc', currency: 'USD', rate_to_mxn: 1720, start_date: '2026-12-01' })]
    const result = computeRealAvailable({
      accounts: [
        { ...base, uuid: 'bank', name: 'BBVA', type: 'checking', currency: 'MXN', current_balance: 10000_00, balance_date: '2026-12-01' },
        cash('usd', 100_00),
      ],
      cards: [],
      buffer: 0,
      trips,
      asOf: '2026-12-15',
    })
    expect(result.foreignCash).toBe(1720_00)
    expect(result.cash).toBe(1720_00)
    expect(result.total).toBe(11720_00)
    expect(result.fxEstimate).toBe(true)
    expect(result.foreignCashUnrated).toBe(false)
  })

  test('leaves unrated foreign cash out of liquid', () => {
    const result = computeRealAvailable({
      accounts: [cash('usd', 50_00)],
      cards: [],
      buffer: 0,
      trips: [],
      asOf: '2026-12-15',
    })
    expect(result.cash).toBe(0)
    expect(result.foreignCashUnrated).toBe(true)
    expect(rateForAccount(cash('usd', 50_00), [], '2026-12-15')).toBeNull()
  })
})
