import { roundMoney } from '../lib/money'
import type { StoreName } from './db'

type Row = Record<string, unknown>

/**
 * Every stored amount, by store. Update this list when a money field is added: the pesos → centavos upgrade and
 * old-backup import both read it, and a field missing here would stay 100× too small.
 */
export const MONEY_FIELDS: Partial<Record<StoreName, string[]>> = {
  accounts: ['current_balance', 'opening_balance'],
  credit_cards: ['limit', 'current_balance', 'opening_balance', 'statement_balance', 'minimum_payment'],
  transactions: ['amount', 'original_amount', 'fx_rate'],
  transaction_lines: ['line_total', 'unit_price'],
  savings_buckets: ['target', 'income_share.amount', 'initial_balance'],
  savings_rules: ['action.amount'],
  bucket_moves: ['amount'],
  recurring_items: ['amount'],
  recurring_overrides: ['amount'],
  loans: ['principal', 'installment_amount'],
  loan_installments: ['amount', 'principal_part', 'interest_part'],
  budgets: ['limit_mxn'],
  settings: ['buffer_mxn', 'second_income_rule.travel_mxn'],
  projection_scenarios: ['amount', 'income_monthly', 'extra_expenses', 'daily_spend'],
  plan_items: ['amount', 'amount_min', 'bucket_draws[].amount'],
  planned_contributions: ['amount'],
  fx_trips: ['rate_to_mxn'],
}

/** Unit prices keep fractions of a centavo (a price per gram); everything else is whole centavos. */
const FRACTIONAL = new Set(['unit_price'])

function scale(value: unknown, field: string): unknown {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value
  return FRACTIONAL.has(field) ? Math.round(value * 100 * 10_000) / 10_000 : roundMoney(value * 100)
}

function scalePath(row: Row, path: string[]): Row {
  const [head, ...rest] = path
  if (head.endsWith('[]')) {
    const key = head.slice(0, -2)
    const list = row[key]
    if (!Array.isArray(list)) return row
    return { ...row, [key]: list.map((item: unknown) => (item && typeof item === 'object' ? scalePath(item as Row, rest) : item)) }
  }
  if (!(head in row)) return row
  if (rest.length === 0) return { ...row, [head]: scale(row[head], head) }
  const child = row[head]
  return child && typeof child === 'object' ? { ...row, [head]: scalePath(child as Row, rest) } : row
}

/** A row saved in pesos, with every amount moved to centavos. Missing and null fields stay as they are. */
export function pesosToCents<T>(store: StoreName, row: T): T {
  let next = row as Row
  for (const field of MONEY_FIELDS[store] ?? []) next = scalePath(next, field.split('.'))
  return next as T
}
