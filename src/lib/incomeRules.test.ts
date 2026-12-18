import { describe, expect, test } from 'bun:test'
import type { BucketMove, Category, RecurringItem, SavingsBucket, Transaction } from '../db/types'
import { incomeCycle } from './cycle'
import {
  unpaidBeforeIncome,
  suggestedIncomeLink,
  customShares,
  fitInOrder,
  incomeRank,
  isRuleIncome,
  pendingRuleIncomes,
  planFirstIncome,
  planSecondIncome,
  scheduledIncomeMatches,
} from './incomeRules'

const stamp = '2026-09-01T00:00:00.000Z'

const slot = (uuid: string, due_day: number): RecurringItem => ({
  uuid,
  updated_at: stamp,
  name: uuid,
  type: 'income',
  amount: null,
  due_day,
  account_id: null,
  category_id: null,
  start_date: '2026-01-01',
  active: true,
})

const main: Category = { uuid: 'main', updated_at: stamp, key: 'contract_income', name: 'Ingreso principal', kind: 'income' }
const repay: Category = { uuid: 'repay', updated_at: stamp, key: 'loan_repayment', name: 'Cobro de préstamo', kind: 'income' }

const income = (date: string, fields: Partial<Transaction> = {}) =>
  ({ type: 'income', date, category_id: 'main', recurring_id: null, ...fields }) as const

const slots = [slot('late', 30), slot('mid', 15)]

describe('income rank', () => {
  test('the earlier payday is the first income, the later one the second', () => {
    expect(incomeRank(income('2026-09-15'), slots)).toBe('first')
    expect(incomeRank(income('2026-09-30'), slots)).toBe('second')
  })

  test('an income a couple of days off still matches the nearest payday', () => {
    expect(incomeRank(income('2026-09-13'), slots)).toBe('first')
    expect(incomeRank(income('2026-10-01'), slots)).toBe('second')
  })

  test('a linked recurring income uses its own slot', () => {
    expect(incomeRank(income('2026-09-20', { recurring_id: 'late' }), slots)).toBe('second')
  })

  test('one payday a month is always the first income, no schedule means ask', () => {
    expect(incomeRank(income('2026-09-28'), [slot('only', 1)])).toBe('first')
    expect(incomeRank(income('2026-09-28'), [])).toBeNull()
  })

  test('only the main income or a scheduled income triggers the rules', () => {
    expect(isRuleIncome(income('2026-09-15'), [main, repay], [])).toBe(true)
    expect(isRuleIncome(income('2026-09-15', { category_id: 'repay' }), [main, repay], [])).toBe(false)
    expect(isRuleIncome(income('2026-09-15', { category_id: 'repay', recurring_id: 'mid' }), [main, repay], slots)).toBe(true)
  })
})

describe('first-income rule', () => {
  test('the leftover is what was there before this income, minus reserved money and card debt', () => {
    const plan = planFirstIncome({ liquid: 30000, income: 20000, reserved: 2000, cardReserve: 3000 })
    expect(plan.remainder).toBe(5000)
    expect(plan.suggested).toBe(5000)
  })

  test('a negative leftover suggests nothing', () => {
    const plan = planFirstIncome({ liquid: 18000, income: 20000, reserved: 0, cardReserve: 0 })
    expect(plan.remainder).toBe(-2000)
    expect(plan.suggested).toBe(0)
  })
})

describe('second-income rule', () => {
  test('retirement defaults to a share of the cycle (1er + 2º), travel is capped by what is left of this paycheck', () => {
    const plan = planSecondIncome({
      income: 20000,
      priorIncome: 20000,
      retirementPct: 0.2,
      retirementBase: 'cycle_total',
      travelMax: 5000,
      available: 15000,
    })
    expect(plan.retirement).toBe(8000)
    expect(plan.travel).toBe(5000)
    expect(plan.short).toBe(0)
  })

  test('this_income base keeps retirement on the paycheck alone', () => {
    const plan = planSecondIncome({
      income: 20000,
      priorIncome: 20000,
      retirementPct: 0.2,
      retirementBase: 'this_income',
      travelMax: 5000,
      available: 15000,
    })
    expect(plan.retirement).toBe(4000)
    expect(plan.travel).toBe(5000)
  })

  test('a small income caps travel at what remains', () => {
    const plan = planSecondIncome({
      income: 5000,
      priorIncome: 0,
      retirementPct: 0.2,
      retirementBase: 'this_income',
      travelMax: 5000,
      available: 10000,
    })
    expect(plan.travel).toBe(4000)
  })

  test('short when the moves exceed Real Available, and fitting lowers travel first', () => {
    const plan = planSecondIncome({ income: 20000, retirementPct: 0.2, travelMax: 5000, available: 6000 })
    expect(plan.short).toBe(3000)
    expect(fitInOrder([plan.retirement, plan.travel], 6000)).toEqual([4000, 2000])
    expect(fitInOrder([plan.retirement, plan.travel], 3000)).toEqual([3000, 0])
    expect(fitInOrder([plan.retirement, plan.travel], -500)).toEqual([0, 0])
  })

  test('custom buckets join the rule of their income, and fitting cuts them after the system buckets', () => {
    const custom = (uuid: string, sort_order: number, income_share: SavingsBucket['income_share'], archived = false) =>
      ({ uuid, updated_at: stamp, name: uuid, rule_type: 'custom', target: null, account_id: null, sort_order, archived, income_share }) as SavingsBucket
    const buckets = [
      custom('gifts', 2, { income: 'both', amount: 300 }),
      custom('car', 1, { income: 'second', amount: 1000 }),
      custom('pet', 3, { income: 'first', amount: 200 }),
      custom('old', 4, { income: 'both', amount: 500 }, true),
      custom('none', 5, null),
      { ...custom('travel', 0, { income: 'both', amount: 900 }), rule_type: 'travel' } as SavingsBucket,
    ]
    expect(customShares(buckets, 'second').map((s) => [s.bucket.uuid, s.amount])).toEqual([['car', 1000], ['gifts', 300]])
    expect(customShares(buckets, 'first').map((s) => s.bucket.uuid)).toEqual(['gifts', 'pet'])
    expect(fitInOrder([4000, 1000, 1000, 300], 5500)).toEqual([4000, 1000, 500, 0])
  })
})

describe('scheduled income link', () => {
  const recorded = { uuid: 'tx1', recurring_id: 'mid', occurrence: '2026-09-15' } as Transaction

  test('suggests the nearest unrecorded payday first', () => {
    const matches = scheduledIncomeMatches(slots, [], '2026-09-14')
    expect(matches[0]).toMatchObject({ item: { uuid: 'mid' }, occurrence: '2026-09-15' })
  })

  test('skips paydays that already have an income, unless it is the one being edited', () => {
    expect(scheduledIncomeMatches(slots, [recorded], '2026-09-14').some((m) => m.occurrence === '2026-09-15')).toBe(false)
    expect(scheduledIncomeMatches(slots, [recorded], '2026-09-14', 'tx1')[0].occurrence).toBe('2026-09-15')
  })

  test('ignores paydays far from the date', () => {
    expect(scheduledIncomeMatches([slot('mid', 15)], [], '2026-09-01')).toEqual([])
  })
})

describe('pending rule prompt', () => {
  const today = new Date(2026, 8, 17, 12)
  const cycle = incomeCycle(slots, today)
  const tx = (uuid: string, date: string, fields: Partial<Transaction> = {}) =>
    ({ uuid, updated_at: stamp, type: 'income', date, amount: 20000, category_id: 'main', ...fields }) as Transaction
  const move = (income_tx_id: string, source: BucketMove['source']) =>
    ({ uuid: `m-${income_tx_id}`, updated_at: stamp, bucket_id: 'b', amount: 1000, date: '2026-09-15', reason: '', source, income_tx_id }) as BucketMove
  const pending = (txs: Transaction[], moves: BucketMove[] = [], dismissed: string | null = null) =>
    pendingRuleIncomes(txs, [main, repay], slots, moves, cycle, dismissed, today).map((p) => [p.income.uuid, p.rule])

  test('a main income in this cycle without its rule shows, with its slot', () => {
    expect(pending([tx('a', '2026-09-15')])).toEqual([['a', 'first']])
  })

  test('an income paid a couple of days before the payday still counts', () => {
    expect(pending([tx('a', '2026-09-13')])).toEqual([['a', 'first']])
  })

  test('earlier cycles, future dates, and other income types stay out', () => {
    expect(pending([tx('old', '2026-08-31'), tx('later', '2026-09-20'), tx('repay', '2026-09-15', { category_id: 'repay' })])).toEqual([])
  })

  test('the prompt clears once the matching rule has moves', () => {
    expect(pending([tx('a', '2026-09-15')], [move('a', 'first_income')])).toEqual([])
    expect(pending([tx('a', '2026-09-15')], [move('a', 'manual')])).toEqual([['a', 'first']])
  })

  test('Ahora no hides incomes up to that day, and a later income shows again', () => {
    expect(pending([tx('a', '2026-09-15')], [], '2026-09-16')).toEqual([])
    expect(pending([tx('a', '2026-09-15'), tx('b', '2026-09-17')], [], '2026-09-16')).toEqual([['b', 'first']])
  })

  test('without a schedule it looks back 15 days and leaves the rule to the user', () => {
    const open = incomeCycle([], today)
    const result = pendingRuleIncomes([tx('a', '2026-09-05'), tx('b', '2026-09-01')], [main], [], [], open, null, today)
    expect(result.map((p) => [p.income.uuid, p.rule])).toEqual([['a', null]])
  })
})

describe('suggestedIncomeLink', () => {
  const pay = { uuid: 'q', updated_at: '', name: 'Quincena', type: 'income', amount: 1_500_000, due_day: 15, account_id: null, category_id: null, start_date: '2026-01-01', active: true } as RecurringItem
  const matches = [{ item: pay, occurrence: '2026-11-15', distance: 1 }]

  test('links only an amount close to what the payday expects', () => {
    expect(suggestedIncomeLink(matches, 1_480_000)?.item.uuid).toBe('q')
    expect(suggestedIncomeLink(matches, 30_000)).toBeUndefined()
    expect(suggestedIncomeLink(matches, null)).toBeUndefined()
  })

  test('uses the adjusted amount for that date', () => {
    const bonus = [{ uuid: 'o', updated_at: '', recurring_id: 'q', occurrence: '2026-11-15', amount: 3_000_000 }]
    expect(suggestedIncomeLink(matches, 2_900_000, bonus)?.item.uuid).toBe('q')
    expect(suggestedIncomeLink(matches, 1_500_000, bonus)).toBeUndefined()
  })
})

describe('unpaidBeforeIncome', () => {
  const row = (key: string, date: string, amount: number) => ({ key, kind: 'bill' as const, date: new Date(`${date}T12:00:00`), label: key, amount, overdue: true })

  test('counts what was due before the income and every issued invoice, never later bills', () => {
    const rent = row('rent', '2026-11-10', 800_000)
    const internet = row('internet', '2026-11-20', 60_000)
    const invoice = row('sat', '2026-12-17', 400_000)
    expect(unpaidBeforeIncome([rent, internet, invoice], [invoice], '2026-11-15')).toBe(1_200_000)
  })

  test('the first rule leaves owed money out of the remainder', () => {
    expect(planFirstIncome({ liquid: 2_000_000, income: 1_500_000, reserved: 0, cardReserve: 0, unpaid: 300_000 }).suggested).toBe(200_000)
  })
})
