import type { PercentBase, RuleAction, SavingsRuleSlot } from '../../db/types'
import { formatMoney } from '../../lib/format'
import { PERCENT_BASE_LABEL } from '../../lib/savingsRules'

export type Mode = 'view' | 'add' | 'withdraw' | 'transfer' | 'setup' | 'fijar' | 'recognize'

export const NEW_BUCKET = 'new'

export type TriggerChoice = SavingsRuleSlot | 'month_end' | 'month_day' | 'none'

export type ActionChoice = RuleAction['type'] | 'none'

export const TRIGGER_OPTIONS: { value: TriggerChoice; label: string }[] = [
  { value: 'none', label: 'Sin regla' },
  { value: 'first', label: '1º ingreso' },
  { value: 'second', label: '2º ingreso' },
  { value: 'both', label: 'Ambos ingresos' },
  { value: 'month_end', label: 'Último día del mes' },
  { value: 'month_day', label: 'Día del mes' },
]

export const ACTION_OPTIONS: { value: ActionChoice; label: string }[] = [
  { value: 'remainder', label: 'Sobrante del ingreso anterior' },
  { value: 'percent', label: 'Porcentaje' },
  { value: 'fixed', label: 'Monto fijo' },
  { value: 'fixed_capped', label: 'Tope tras otras líneas del ingreso' },
  { value: 'real_available', label: 'Disponible real' },
]

export const INCOME_ACTION_OPTIONS = ACTION_OPTIONS
export const CALENDAR_ACTION_OPTIONS = ACTION_OPTIONS.filter(
  (row) => row.value === 'fixed' || row.value === 'real_available',
)

export const BASE_OPTIONS: { value: PercentBase; label: string }[] = [
  { value: 'cycle_total', label: PERCENT_BASE_LABEL.cycle_total },
  { value: 'this_income', label: PERCENT_BASE_LABEL.this_income },
]

/** @deprecated Prefer TRIGGER_OPTIONS; kept for dossier slot labels. */
export const SHARE_OPTIONS = [
  { value: 'none' as const, label: 'Nada' },
  { value: 'first' as const, label: '1º ingreso' },
  { value: 'second' as const, label: '2º ingreso' },
  { value: 'both' as const, label: 'Ambos' },
]

export const money = (value: number) => formatMoney(value, 'MXN')

export const RULES_WINDOW_DAYS = 62
