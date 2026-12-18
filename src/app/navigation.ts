import type { Transaction } from '../db/types'

export const TABS = [
  { id: 'inicio', label: 'Inicio' },
  { id: 'tiempo', label: 'Tiempo' },
  { id: 'movimientos', label: 'Movimientos' },
  { id: 'ahorro', label: 'Ahorro' },
  { id: 'proyeccion', label: 'Planear' },
] as const

export type TabId = (typeof TABS)[number]['id']

/**
 * Every form the add route can open. `group` places it in the Agregar sheet: Registrar is money that already moved,
 * Crear is something that drives the future. The savings rule has no group: it opens from an income, never the sheet.
 */
export const ADD_TYPES = [
  { id: 'expense', label: 'Gasto', key: 'G', group: 'record' },
  { id: 'income', label: 'Ingreso', key: 'I', group: 'record' },
  { id: 'transfer', label: 'Transferencia', key: 'T', group: 'record' },
  { id: 'cc_payment', label: 'Pago TDC', key: 'P', group: 'record' },
  { id: 'refund', label: 'Reembolso', key: 'E', group: 'record' },
  { id: 'payday', label: 'Día de ingreso', key: 'D', group: 'create' },
  { id: 'recurring', label: 'Pago programado', key: 'F', group: 'create' },
  { id: 'loan', label: 'Préstamo', key: 'L', group: 'create' },
  { id: 'bucket', label: 'Apartado', key: 'A', group: 'create' },
  { id: 'savings_rule', label: 'Regla de ahorro', key: 'R', group: null },
] as const

export type AddType = (typeof ADD_TYPES)[number]['id']

export const ADD_GROUPS = [
  { id: 'record', title: 'Registrar', hint: 'Dinero que ya se movió.' },
  { id: 'create', title: 'Crear', hint: 'Lo que viene: ingresos y pagos que se repiten, préstamos y apartados.' },
] as const

export const MOVEMENT_VIEWS = [
  { id: 'list', label: 'Lista' },
  { id: 'stats', label: 'Estadísticas' },
  { id: 'budget', label: 'Presupuesto' },
  { id: 'prices', label: 'Precios' },
] as const

export type MovementView = (typeof MOVEMENT_VIEWS)[number]['id']

export interface AddPrefill {
  amount?: number
  category_id?: string | null
  category_key?: string
  account_id?: string | null
  to_account_id?: string | null
  cc_id?: string | null
  notes?: string
  date?: string
  recurring_id?: string
  occurrence?: string
  loan_installment_id?: string
  income_tx_id?: string
  rule?: 'first' | 'second'
  /** Calendar savings rule to apply (with rule_period). */
  savings_rule_id?: string
  rule_period?: string
}

export type SubScreen = 'accounts' | 'commitments' | 'loans' | 'settings' | 'travel'

export const SUB_SCREEN_LABEL: Record<SubScreen, string> = {
  accounts: 'Cuentas',
  commitments: 'Pagos programados',
  loans: 'Préstamos',
  settings: 'Ajustes',
  travel: 'Viajes',
}

/** The ≡ menu: setup screens that belong to no single tab. */
export const MENU_SCREENS: { id: SubScreen; label: string; hint: string }[] = [
  { id: 'accounts', label: 'Cuentas y tarjetas', hint: 'Saldos, tarjetas y ajustes de saldo' },
  { id: 'commitments', label: 'Pagos programados', hint: 'Días de ingreso, pagos que se repiten y pagos únicos' },
  { id: 'loans', label: 'Préstamos', hint: 'Lo que debes y lo que te deben' },
  { id: 'travel', label: 'Viajes', hint: 'Tipo de cambio y fechas para gastos en otra moneda' },
  { id: 'settings', label: 'Ajustes y respaldo', hint: 'Colchón, reglas, categorías y respaldo' },
]

export type Route =
  /** `wish` opens Planear's new-wish form with these values (in memory only, like `prefill`). */
  | { kind: 'tab'; tab: TabId; wish?: AddPrefill }
  | { kind: 'add'; type: AddType; from: TabId; prefill?: AddPrefill; screen?: SubScreen; editing?: Transaction }
  | { kind: 'screen'; screen: SubScreen; from: TabId }

export type EditableTransaction = Transaction & { type: Exclude<Transaction['type'], 'adjustment'> }

export function isEditable(tx: Transaction): tx is EditableTransaction {
  return tx.type !== 'adjustment' && !tx.loan_extra_id && !tx.bucket_id
}

export function prefillFrom(tx: Transaction): AddPrefill {
  return {
    amount: tx.amount,
    date: tx.date,
    account_id: tx.account_id,
    to_account_id: tx.to_account_id,
    cc_id: tx.cc_id,
    category_id: tx.category_id,
    notes: tx.notes,
    recurring_id: tx.recurring_id ?? undefined,
    occurrence: tx.occurrence ?? undefined,
    loan_installment_id: tx.loan_installment_id ?? undefined,
  }
}

export function tabLabel(id: TabId): string {
  return TABS.find((tab) => tab.id === id)?.label ?? id
}

export function addLabel(id: AddType): string {
  return ADD_TYPES.find((type) => type.id === id)?.label ?? id
}
