import type { Account, CreditCard, Loan, RecurringItem } from '../db/types'

export type SetupStepId = 'money' | 'paydays' | 'bills' | 'cards' | 'loans' | 'backup'

export interface SetupStep {
  id: SetupStepId
  label: string
  hint: string
  done: boolean
  /** Optional steps can be marked “No aplica”. */
  optional: boolean
  /** Done because the user marked it “No aplica”, not because it was set up. */
  skipped: boolean
}

export interface SetupInput {
  accounts: Account[]
  cards: CreditCard[]
  recurring: RecurringItem[]
  loans: Loan[]
  lastBackup: string | null
  skipped: SetupStepId[]
}

/** What Disponible real needs to be right, in the order a new user sets it up. */
export function setupSteps({ accounts, cards, recurring, loans, lastBackup, skipped }: SetupInput): SetupStep[] {
  const skip = new Set(skipped)
  const active = (type: RecurringItem['type']) => recurring.some((item) => item.active && item.type === type)
  const steps: Omit<SetupStep, 'skipped'>[] = [
    { id: 'money', label: 'Saldo o cuentas', hint: 'Cuánto tienes hoy y dónde está.', done: accounts.some((a) => !a.archived), optional: false },
    { id: 'paydays', label: 'Días de ingreso', hint: 'Sin ellos, Disponible real es un estimado de 15 días.', done: active('income'), optional: false },
    { id: 'bills', label: 'Pagos programados', hint: 'Renta, servicios: se apartan antes de tu próximo ingreso.', done: active('bill') || skip.has('bills'), optional: true },
    { id: 'cards', label: 'Tarjetas', hint: 'Su deuda se aparta completa.', done: cards.some((c) => !c.archived) || skip.has('cards'), optional: true },
    { id: 'loans', label: 'Préstamos', hint: 'Lo que debes o te deben.', done: loans.length > 0 || skip.has('loans'), optional: true },
    { id: 'backup', label: 'Respaldo', hint: 'Tus datos solo viven en este dispositivo.', done: lastBackup !== null, optional: false },
  ]
  const setUp: Record<SetupStepId, boolean> = {
    money: true,
    paydays: true,
    bills: active('bill'),
    cards: cards.some((c) => !c.archived),
    loans: loans.length > 0,
    backup: true,
  }
  return steps.map((step) => ({ ...step, skipped: step.optional && skip.has(step.id) && !setUp[step.id] }))
}

export function setupComplete(steps: SetupStep[]): boolean {
  return steps.every((step) => step.done)
}
