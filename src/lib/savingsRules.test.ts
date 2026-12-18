import { describe, expect, test } from 'bun:test'
import type { BucketMove, SavingsBucket, SavingsRule } from '../db/types'
import {
  actionAllowedOnTrigger,
  calendarDuePeriod,
  dueCalendarRules,
  suggestCalendarRule,
  suggestRuleMoves,
} from './savingsRules'

const stamp = '2026-09-01T00:00:00.000Z'
const bucket = (uuid: string, rule_type: SavingsBucket['rule_type']): SavingsBucket => ({
  uuid,
  updated_at: stamp,
  name: uuid,
  rule_type,
  target: null,
  account_id: null,
})
const rule = (fields: Partial<SavingsRule> & Pick<SavingsRule, 'uuid' | 'bucket_id' | 'action' | 'trigger'>): SavingsRule => ({
  updated_at: stamp,
  name: fields.uuid,
  enabled: true,
  sort_order: 0,
  system_key: null,
  ...fields,
})

describe('suggestRuleMoves', () => {
  const buckets = [bucket('retiro', 'retirement'), bucket('viajes', 'travel'), bucket('auto', 'custom')]

  test('percent of cycle_total uses prior + this income', () => {
    const rules = [
      rule({
        uuid: 'r1',
        bucket_id: 'retiro',
        system_key: 'retirement',
        sort_order: 1,
        trigger: { type: 'main_income', slot: 'second' },
        action: { type: 'percent', pct: 0.2, base: 'cycle_total' },
      }),
    ]
    const [row] = suggestRuleMoves({
      slot: 'second',
      income: 10000,
      priorIncome: 15000,
      rules,
      buckets,
      dateLabel: '30 sep',
    })
    expect(row.amount).toBe(5000)
  })

  test('fixed_capped leaves room after prior percent lines', () => {
    const rules = [
      rule({
        uuid: 'r1',
        bucket_id: 'retiro',
        system_key: 'retirement',
        sort_order: 1,
        trigger: { type: 'main_income', slot: 'second' },
        action: { type: 'percent', pct: 0.5, base: 'this_income' },
      }),
      rule({
        uuid: 'r2',
        bucket_id: 'viajes',
        system_key: 'travel',
        sort_order: 2,
        trigger: { type: 'main_income', slot: 'second' },
        action: { type: 'fixed_capped', amount: 5000, cap: 'income_after_prior' },
      }),
    ]
    const rows = suggestRuleMoves({
      slot: 'second',
      income: 8000,
      priorIncome: 0,
      rules,
      buckets,
      dateLabel: '30 sep',
    })
    expect(rows.map((row) => row.amount)).toEqual([4000, 4000])
  })

  test('disabled rules are skipped', () => {
    const rules = [
      rule({
        uuid: 'r1',
        bucket_id: 'retiro',
        system_key: 'retirement',
        enabled: false,
        trigger: { type: 'main_income', slot: 'second' },
        action: { type: 'percent', pct: 0.2, base: 'this_income' },
      }),
    ]
    expect(suggestRuleMoves({ slot: 'second', income: 10000, priorIncome: 0, rules, buckets, dateLabel: 'x' })).toEqual([])
  })

  test('real_available on an income rule uses the snapshot total', () => {
    const rules = [
      rule({
        uuid: 'r1',
        bucket_id: 'retiro',
        trigger: { type: 'main_income', slot: 'first' },
        action: { type: 'real_available' },
      }),
    ]
    const [row] = suggestRuleMoves({
      slot: 'first',
      income: 10000,
      priorIncome: 0,
      rules,
      buckets,
      realAvailable: 3210,
      dateLabel: '15 sep',
    })
    expect(row.amount).toBe(3210)
  })
})

describe('calendar rules', () => {
  const buckets = [bucket('emergencia', 'emergency')]

  test('month_end before the last day uses the previous month', () => {
    const { dueDate, period } = calendarDuePeriod('month_end', new Date(2026, 2, 15, 12))
    expect(period).toBe('2026-02')
    expect(dueDate.getDate()).toBe(28)
  })

  test('month_end on the last day uses this month', () => {
    const { period } = calendarDuePeriod('month_end', new Date(2026, 2, 31, 12))
    expect(period).toBe('2026-03')
  })

  test('day of month clamps short months and picks the prior period before that day', () => {
    const early = calendarDuePeriod({ day: 31 }, new Date(2026, 1, 10, 12))
    expect(early.period).toBe('2026-01-31')
    const onDay = calendarDuePeriod({ day: 31 }, new Date(2026, 1, 28, 12))
    expect(onDay.period).toBe('2026-02-28')
  })

  test('dueCalendarRules skips applied periods', () => {
    const calendar = rule({
      uuid: 'cal',
      bucket_id: 'emergencia',
      trigger: { type: 'calendar', when: 'month_end' },
      action: { type: 'real_available' },
    })
    const today = new Date(2026, 2, 15, 12)
    expect(dueCalendarRules([calendar], today, [])).toHaveLength(1)
    const move = {
      uuid: 'm1',
      updated_at: stamp,
      bucket_id: 'emergencia',
      amount: 100,
      date: '2026-02-28',
      reason: 'x',
      source: 'calendar_rule',
      rule_id: 'cal',
      rule_period: '2026-02',
    } as BucketMove
    expect(dueCalendarRules([calendar], today, [move])).toEqual([])
  })

  test('suggestCalendarRule uses Disponible real and rejects income-only actions', () => {
    const ok = rule({
      uuid: 'cal',
      bucket_id: 'emergencia',
      trigger: { type: 'calendar', when: 'month_end' },
      action: { type: 'real_available' },
    })
    expect(suggestCalendarRule(ok, buckets, 4500, '28 feb')?.amount).toBe(4500)
    expect(actionAllowedOnTrigger({ type: 'remainder' }, { type: 'calendar', when: 'month_end' })).toBe(false)
    expect(actionAllowedOnTrigger({ type: 'real_available' }, { type: 'calendar', when: 'month_end' })).toBe(true)
  })
})
