import type { IncomeShare } from '../../db/types'
import { formatMoney } from '../../lib/format'

export type Mode = 'view' | 'add' | 'withdraw' | 'transfer' | 'setup' | 'fijar' | 'recognize'

export const NEW_BUCKET = 'new'

export type ShareChoice = IncomeShare['income'] | 'none'

export const SHARE_OPTIONS: { value: ShareChoice; label: string }[] = [
  { value: 'none', label: 'Nada' },
  { value: 'first', label: '1er ingreso' },
  { value: 'second', label: '2º ingreso' },
  { value: 'both', label: 'Ambos' },
]

export const money = (value: number) => formatMoney(value, 'MXN')

export const RULES_WINDOW_DAYS = 62
