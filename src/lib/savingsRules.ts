import type {
  BucketMove,
  CalendarWhen,
  Category,
  PercentBase,
  RecurringItem,
  RecurringOverride,
  RuleAction,
  RuleSystemKey,
  RuleTrigger,
  SavingsBucket,
  SavingsRule,
  Settings,
  Transaction,
} from '../db/types'
import { FALLBACK_CYCLE_DAYS, itemOccurrences, occurrenceAmount, overrideIndex } from './cycle'
import { dateToIso, dayInMonth, isoToDate } from './dates'
import { incomeRank, incomeSlots, isRuleIncome, openRuleMoves, type IncomeRule } from './incomeRules'
import { roundMoney } from './money'

export const PERCENT_BASE_LABEL: Record<PercentBase, string> = {
  cycle_total: 'Suma del ciclo (1º + 2º)',
  this_income: 'Solo este ingreso',
}

export const SYSTEM_RULE_ORDER: Record<RuleSystemKey, number> = {
  emergency: 0,
  retirement: 1,
  travel: 2,
}

export function isMainIncomeTrigger(trigger: RuleTrigger): trigger is Extract<RuleTrigger, { type: 'main_income' }> {
  return trigger.type === 'main_income'
}

export function isCalendarTrigger(trigger: RuleTrigger): trigger is Extract<RuleTrigger, { type: 'calendar' }> {
  return trigger.type === 'calendar'
}

/** Income-only actions cannot run on a calendar trigger. */
export function actionAllowedOnTrigger(action: RuleAction, trigger: RuleTrigger): boolean {
  if (trigger.type === 'calendar') {
    return action.type === 'fixed' || action.type === 'real_available'
  }
  return true
}

export function rulesForSlot(rules: SavingsRule[], slot: IncomeRule): SavingsRule[] {
  return rules
    .filter(
      (rule) =>
        rule.enabled &&
        rule.trigger.type === 'main_income' &&
        (rule.trigger.slot === 'both' || rule.trigger.slot === slot),
    )
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'es'))
}

export function rulesForBucket(rules: SavingsRule[], bucketId: string): SavingsRule[] {
  return rules.filter((rule) => rule.bucket_id === bucketId).sort((a, b) => a.sort_order - b.sort_order)
}

export function systemRule(rules: SavingsRule[], key: RuleSystemKey): SavingsRule | undefined {
  return rules.find((rule) => rule.system_key === key)
}

/**
 * The 1er ingreso amount paired with a 2º ingreso: a logged first-rank main income in the lookback window,
 * otherwise that payday's scheduled amount, otherwise 0.
 */
export function cyclePriorIncomeAmount(
  second: Pick<Transaction, 'uuid' | 'date' | 'type' | 'category_id' | 'recurring_id' | 'occurrence'>,
  transactions: Transaction[],
  categories: Category[],
  recurring: RecurringItem[],
  overrides: RecurringOverride[] = [],
): number {
  const day = isoToDate(second.date)
  const from = new Date(day.getFullYear(), day.getMonth(), day.getDate() - FALLBACK_CYCLE_DAYS * 2, 12)
  const fromIso = dateToIso(from)
  const recorded = transactions
    .filter((tx) => tx.uuid !== second.uuid && tx.date >= fromIso && tx.date <= second.date)
    .filter((tx) => isRuleIncome(tx, categories, recurring) && incomeRank(tx, recurring) === 'first')
    .sort((a, b) => b.date.localeCompare(a.date) || b.uuid.localeCompare(a.uuid))
  if (recorded[0]) return recorded[0].amount

  const firstSlot = incomeSlots(recurring)[0]
  if (!firstSlot) return 0
  const payday = itemOccurrences(firstSlot, from, day).at(-1)
  if (!payday) return 0
  return occurrenceAmount(firstSlot, dateToIso(payday), overrideIndex(overrides)) ?? 0
}

/** For projection: the paired 1st amount for a projected 2nd payday (scheduled/projected list). */
export function priorFromProjected(
  secondDate: Date,
  projected: { date: Date; amount: number; rank: IncomeRule | null }[],
  transactions: Transaction[],
  categories: Category[],
  recurring: RecurringItem[],
  overrides: RecurringOverride[] = [],
): number {
  const secondIso = dateToIso(secondDate)
  const earlierProjected = projected
    .filter((row) => row.rank === 'first' && row.date.getTime() <= secondDate.getTime())
    .sort((a, b) => b.date.getTime() - a.date.getTime())
  if (earlierProjected[0] && dateToIso(earlierProjected[0].date) < secondIso) return earlierProjected[0].amount
  return cyclePriorIncomeAmount(
    { uuid: '', date: secondIso, type: 'income', category_id: null, recurring_id: null, occurrence: null },
    transactions,
    categories,
    recurring,
    overrides,
  )
}

export interface RuleSuggestion {
  rule: SavingsRule
  bucket: SavingsBucket | undefined
  amount: number
  reason: string
}

export interface SuggestRulesInput {
  slot: IncomeRule
  income: number
  priorIncome: number
  rules: SavingsRule[]
  buckets: SavingsBucket[]
  /** Required when a remainder action matches (1er ingreso leftover). */
  remainder?: number
  /** For real_available on an income rule. */
  realAvailable?: number
  dateLabel: string
}

function amountForAction(
  action: RuleAction,
  ctx: { income: number; priorIncome: number; remainder: number; realAvailable: number; priorFromIncome: number },
): { amount: number; nextPrior: number } {
  if (action.type === 'remainder') {
    return { amount: Math.max(0, ctx.remainder), nextPrior: ctx.priorFromIncome }
  }
  if (action.type === 'percent') {
    const base = action.base === 'cycle_total' ? ctx.priorIncome + ctx.income : ctx.income
    const amount = roundMoney(Math.max(0, base * action.pct))
    return { amount, nextPrior: roundMoney(ctx.priorFromIncome + amount) }
  }
  if (action.type === 'fixed') {
    const amount = roundMoney(Math.max(0, action.amount))
    return { amount, nextPrior: roundMoney(ctx.priorFromIncome + amount) }
  }
  if (action.type === 'fixed_capped') {
    const amount = roundMoney(Math.max(0, Math.min(action.amount, ctx.income - ctx.priorFromIncome)))
    return { amount, nextPrior: roundMoney(ctx.priorFromIncome + amount) }
  }
  const amount = roundMoney(Math.max(0, ctx.realAvailable))
  return { amount, nextPrior: ctx.priorFromIncome }
}

/** Expand enabled rules for this income slot into suggested set-aside amounts, in fit order. */
export function suggestRuleMoves(input: SuggestRulesInput): RuleSuggestion[] {
  const bucketById = new Map(input.buckets.map((bucket) => [bucket.uuid, bucket]))
  const matching = rulesForSlot(input.rules, input.slot)
  const out: RuleSuggestion[] = []
  let priorFromIncome = 0

  for (const rule of matching) {
    const bucket = bucketById.get(rule.bucket_id)
    if (bucket?.archived) continue
    const { amount, nextPrior } = amountForAction(rule.action, {
      income: input.income,
      priorIncome: input.priorIncome,
      remainder: input.remainder ?? 0,
      realAvailable: input.realAvailable ?? 0,
      priorFromIncome,
    })
    priorFromIncome = nextPrior
    const reason =
      rule.action.type === 'remainder'
        ? `Sobrante antes del ingreso del ${input.dateLabel}`
        : `${rule.name} · ingreso del ${input.dateLabel}`
    out.push({ rule, bucket, amount, reason })
  }
  return out
}

/** Suggested amount for one calendar rule at apply time. */
export function suggestCalendarRule(
  rule: SavingsRule,
  buckets: SavingsBucket[],
  realAvailable: number,
  dateLabel: string,
): RuleSuggestion | null {
  if (rule.trigger.type !== 'calendar' || !actionAllowedOnTrigger(rule.action, rule.trigger)) return null
  const bucket = buckets.find((row) => row.uuid === rule.bucket_id)
  if (!bucket || bucket.archived) return null
  const { amount } = amountForAction(rule.action, {
    income: 0,
    priorIncome: 0,
    remainder: 0,
    realAvailable,
    priorFromIncome: 0,
  })
  return {
    rule,
    bucket,
    amount,
    reason: `${rule.name} · ${dateLabel}`,
  }
}

export function triggerSummary(trigger: RuleTrigger): string {
  if (trigger.type === 'main_income') {
    if (trigger.slot === 'first') return '1º ingreso'
    if (trigger.slot === 'second') return '2º ingreso'
    return 'Ambos ingresos'
  }
  if (trigger.when === 'month_end') return 'Último día del mes'
  return `Día ${trigger.when.day} del mes`
}

export function actionSummary(action: RuleAction): string {
  if (action.type === 'remainder') return 'Sobrante del ingreso anterior'
  if (action.type === 'percent') {
    const pct = Math.round(action.pct * 1000) / 10
    return action.base === 'cycle_total' ? `${pct}% · suma del ciclo` : `${pct}% · este ingreso`
  }
  if (action.type === 'fixed') return 'Monto fijo'
  if (action.type === 'fixed_capped') return 'Tope tras otras líneas'
  return 'Disponible real'
}

export function ruleSummary(rule: SavingsRule): string {
  return `${triggerSummary(rule.trigger)} · ${actionSummary(rule.action)}`
}

/** Most recent calendar period that is due on or before today. */
export function calendarDuePeriod(when: CalendarWhen, today: Date): { dueDate: Date; period: string } {
  const y = today.getFullYear()
  const m = today.getMonth()
  const noon = new Date(y, m, today.getDate(), 12)

  if (when === 'month_end') {
    const thisEnd = new Date(y, m + 1, 0, 12)
    if (noon.getTime() >= thisEnd.getTime()) {
      return { dueDate: thisEnd, period: `${thisEnd.getFullYear()}-${String(thisEnd.getMonth() + 1).padStart(2, '0')}` }
    }
    const prevEnd = new Date(y, m, 0, 12)
    return { dueDate: prevEnd, period: `${prevEnd.getFullYear()}-${String(prevEnd.getMonth() + 1).padStart(2, '0')}` }
  }

  const day = Math.max(1, Math.min(31, Math.floor(when.day)))
  const thisMonth = dayInMonth(y, m, day)
  if (noon.getTime() >= thisMonth.getTime()) {
    return { dueDate: thisMonth, period: dateToIso(thisMonth) }
  }
  const prev = dayInMonth(y, m - 1, day)
  return { dueDate: prev, period: dateToIso(prev) }
}

function periodApplied(moves: BucketMove[], ruleId: string, period: string): boolean {
  return openRuleMoves(moves).some(
    (move) => move.source === 'calendar_rule' && move.rule_id === ruleId && move.rule_period === period,
  )
}

export interface DueCalendarRule {
  rule: SavingsRule
  period: string
  dueDate: Date
}

/** Enabled calendar rules whose latest due period is on or before today and not yet applied. */
export function dueCalendarRules(rules: SavingsRule[], today: Date, moves: BucketMove[]): DueCalendarRule[] {
  const noon = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12)
  return rules
    .filter((rule) => rule.enabled && rule.trigger.type === 'calendar' && actionAllowedOnTrigger(rule.action, rule.trigger))
    .map((rule) => {
      const when = rule.trigger.type === 'calendar' ? rule.trigger.when : 'month_end'
      const { dueDate, period } = calendarDuePeriod(when, noon)
      return { rule, period, dueDate }
    })
    .filter((row) => row.dueDate.getTime() <= noon.getTime() && !periodApplied(moves, row.rule.uuid, row.period))
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.rule.sort_order - b.rule.sort_order)
}

/** Build the three system rules (+ optional customs from legacy income_share) for seed/migration. */
export function buildDefaultRules(
  buckets: SavingsBucket[],
  legacy?: Settings['second_income_rule'],
): Array<Omit<SavingsRule, 'uuid' | 'updated_at'>> {
  const byType = (type: SavingsBucket['rule_type']) => buckets.find((bucket) => bucket.rule_type === type)
  const emergency = byType('emergency')
  const retirement = byType('retirement')
  const travel = byType('travel')
  const pct = legacy?.retirement_pct ?? 0.2
  const base: PercentBase = legacy?.retirement_base ?? 'cycle_total'
  const travelMax = legacy?.travel_mxn ?? 500_000
  const rows: Array<Omit<SavingsRule, 'uuid' | 'updated_at'>> = []
  if (emergency) {
    rows.push({
      name: emergency.name,
      enabled: true,
      sort_order: SYSTEM_RULE_ORDER.emergency,
      bucket_id: emergency.uuid,
      system_key: 'emergency',
      trigger: { type: 'main_income', slot: 'first' },
      action: { type: 'remainder' },
    })
  }
  if (retirement) {
    rows.push({
      name: retirement.name,
      enabled: true,
      sort_order: SYSTEM_RULE_ORDER.retirement,
      bucket_id: retirement.uuid,
      system_key: 'retirement',
      trigger: { type: 'main_income', slot: 'second' },
      action: { type: 'percent', pct, base },
    })
  }
  if (travel) {
    rows.push({
      name: travel.name,
      enabled: true,
      sort_order: SYSTEM_RULE_ORDER.travel,
      bucket_id: travel.uuid,
      system_key: 'travel',
      trigger: { type: 'main_income', slot: 'second' },
      action: { type: 'fixed_capped', amount: travelMax, cap: 'income_after_prior' },
    })
  }
  for (const bucket of buckets.filter((b) => b.rule_type === 'custom' && !b.archived && b.income_share && b.income_share.amount > 0)) {
    const share = bucket.income_share!
    rows.push({
      name: bucket.name,
      enabled: true,
      sort_order: 10 + (bucket.sort_order ?? 0),
      bucket_id: bucket.uuid,
      system_key: null,
      trigger: { type: 'main_income', slot: share.income },
      action: { type: 'fixed', amount: share.amount },
    })
  }
  return rows
}

/** Resolve rules for projection/wizard when the store is empty (tests / pre-migration). */
export function effectiveRules(rules: SavingsRule[], buckets: SavingsBucket[], settings?: Settings): SavingsRule[] {
  if (rules.length > 0) return rules
  const stamp = '1970-01-01T00:00:00.000Z'
  return buildDefaultRules(buckets, settings?.second_income_rule).map((row, index) => ({
    ...row,
    uuid: `default-${row.system_key ?? row.bucket_id}-${index}`,
    updated_at: stamp,
  }))
}
