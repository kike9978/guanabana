import { installmentPaymentPlan, isUnscheduled, planExtraPayment, type ExtraMode, type ScheduleRow } from '../lib/loans'
import { newRecord, writeAcross } from './db'
import { announceSaved, draftTransaction, recordLoan, recordManyWithInstallments, recordWithInstallments, removeLoan } from './ledger'
import type { Account, Loan, LoanInstallment, RecurringItem, RecurringOverride, Transaction } from './types'

type RecurringFields = Omit<RecurringItem, 'uuid' | 'updated_at'>

export async function createRecurring(fields: RecurringFields): Promise<void> {
  await writeAcross([{ store: 'recurring_items', put: [newRecord<RecurringItem>(fields)] }])
}

export async function updateRecurring(item: RecurringItem, fields: Partial<RecurringFields>, dropOverrides: string[] = []): Promise<void> {
  const updated: RecurringItem = { ...item, ...fields, updated_at: new Date().toISOString() }
  await writeAcross([
    { store: 'recurring_items', put: [updated] },
    { store: 'recurring_overrides', delete: dropOverrides },
  ])
}

export async function deleteRecurring(item: RecurringItem, overrides: RecurringOverride[]): Promise<void> {
  await writeAcross([
    { store: 'recurring_items', delete: [item.uuid] },
    { store: 'recurring_overrides', delete: overrides.filter((row) => row.recurring_id === item.uuid).map((row) => row.uuid) },
  ])
}

/** One override per occurrence: an existing row is updated in place. */
export async function setOverride(existing: RecurringOverride | undefined, fields: Omit<RecurringOverride, 'uuid' | 'updated_at'>): Promise<RecurringOverride> {
  const row = existing
    ? {
        ...existing,
        amount: fields.amount,
        done: fields.done !== undefined ? fields.done : existing.done,
        updated_at: new Date().toISOString(),
      }
    : newRecord<RecurringOverride>(fields)
  await writeAcross([{ store: 'recurring_overrides', put: [row] }])
  return row
}

export async function removeOverride(existing: RecurringOverride): Promise<void> {
  await writeAcross([{ store: 'recurring_overrides', delete: [existing.uuid] }])
}

/** Keeps a bill occurrence open for more linked gastos. Returns the override row. */
export async function ensureBillOccurrenceOpen(
  item: RecurringItem,
  occurrence: string,
  existing: RecurringOverride | undefined,
): Promise<RecurringOverride> {
  if (existing?.done === true || existing?.done === false) return existing
  const amount = existing?.amount ?? item.amount ?? 0
  return setOverride(existing, { recurring_id: item.uuid, occurrence, amount, done: false })
}

/** Closes a bill occurrence so it no longer reserves or appears as pending. */
export async function markBillOccurrenceDone(
  item: RecurringItem,
  occurrence: string,
  existing: RecurringOverride | undefined,
): Promise<RecurringOverride> {
  const amount = existing?.amount ?? item.amount ?? 0
  return setOverride(existing, { recurring_id: item.uuid, occurrence, amount, done: true })
}

const METHOD_FOR_ACCOUNT: Partial<Record<Account['type'], Transaction['payment_method']>> = {
  checking: 'bank',
  cash: 'cash',
  unassigned: 'unassigned',
}

/** Where lent money left from. Without it the loan is saved alone (“Ya lo registré”). */
export interface Disbursement {
  account: Account
  date: string
  category_id: string | null
}

export async function createLoan(
  fields: Omit<Loan, 'uuid' | 'updated_at' | 'status'>,
  rows: ScheduleRow[],
  settledCount = 0,
  disbursement?: Disbursement,
): Promise<void> {
  const loan = newRecord<Loan>({ ...fields, status: 'active' })
  const installments = rows.map((row, index) =>
    newRecord<LoanInstallment>({ ...row, loan_id: loan.uuid, status: index < settledCount ? 'settled' : 'scheduled' }),
  )
  const handedOver = disbursement && loan.direction === 'lent'
    ? draftTransaction({
        type: 'expense',
        amount: loan.principal,
        date: disbursement.date,
        account_id: disbursement.account.uuid,
        payment_method: METHOD_FOR_ACCOUNT[disbursement.account.type] ?? 'bank',
        category_id: disbursement.category_id,
        notes: `Préstamo ${loan.name}`,
        loan_id: loan.uuid,
      })
    : undefined
  await recordLoan(loan, installments, handedOver)
}

export async function recordExtraPayment(
  loan: Loan,
  data: { installments: LoanInstallment[]; transactions: Transaction[] },
  fields: {
    amount: number
    date: string
    account_id: string
    payment_method: Transaction['payment_method']
    category_id: string | null
    mode: ExtraMode
  },
): Promise<void> {
  const plan = planExtraPayment(loan, data.installments, data.transactions, fields.amount, fields.mode)
  const record = draftTransaction({
    type: loan.direction === 'borrowed' ? 'expense' : 'income',
    amount: fields.amount,
    date: fields.date,
    account_id: fields.account_id,
    payment_method: loan.direction === 'borrowed' ? fields.payment_method : null,
    category_id: fields.category_id,
    notes: `${isUnscheduled(loan) ? 'Abono' : 'Abono extra'} ${loan.name}`,
    loan_extra_id: loan.uuid,
  })
  const now = new Date().toISOString()
  const replaced = plan.replaced.map((row) => ({ ...row, status: 'superseded' as const, replaced_by: record.uuid, updated_at: now }))
  const created = plan.rows.map((row) =>
    newRecord<LoanInstallment>({ ...row, loan_id: loan.uuid, status: 'scheduled', created_by: record.uuid }),
  )
  await recordWithInstallments(record, [...replaced, ...created])
}

/** Keeps the lending movement unless `disbursement` is passed; then it is deleted and its balance comes back. */
/** Movements that paid or collected this loan: installment payments and abonos. */
export function loanPaymentRows(loan: Loan, installments: LoanInstallment[], transactions: Transaction[]): Transaction[] {
  const rows = new Set(installments.filter((row) => row.loan_id === loan.uuid).map((row) => row.uuid))
  return transactions.filter((tx) => tx.loan_extra_id === loan.uuid || (tx.loan_installment_id && rows.has(tx.loan_installment_id)))
}

export async function deleteLoan(
  loan: Loan,
  installments: LoanInstallment[],
  disbursement?: Transaction,
  payments: { action: 'delete' | 'keep'; rows: Transaction[] } = { action: 'keep', rows: [] },
): Promise<void> {
  const rows = installments.filter((row) => row.loan_id === loan.uuid).map((row) => row.uuid)
  await removeLoan(loan, rows, disbursement, payments)
}

export type LoanDetails = Pick<Loan, 'name' | 'lender_label' | 'pay_from_account_id'>

/** Details and unpaid rows only. Paid rows and balances never change here. */
export async function updateLoan(loan: Loan, details: LoanDetails, rows: LoanInstallment[]): Promise<void> {
  const now = new Date().toISOString()
  await writeAcross([
    { store: 'loans', put: [{ ...loan, ...details, updated_at: now }] },
    { store: 'loan_installments', put: rows.map((row) => ({ ...row, updated_at: now })) },
  ])
}

export async function setLoanStatus(loan: Loan, status: Loan['status']): Promise<void> {
  const updated: Loan = { ...loan, status, updated_at: new Date().toISOString() }
  await writeAcross([{ store: 'loans', put: [updated] }])
}

/** The movement fields of an installment payment, as the expense or income form collected them. */
export type InstallmentPaymentFields = Pick<Transaction, 'amount' | 'date' | 'account_id' | 'cc_id' | 'payment_method' | 'category_id' | 'notes'>

/**
 * Pays one installment with whatever amount the user typed, in one write:
 * - exact: the usual payment, linked by `loan_installment_id`;
 * - less: an abono (`loan_extra_id`) that replaces the installment with one for what is still due, so the rest stays
 *   reserved and deleting the abono brings the original back;
 * - more: the installment payment plus an abono extra for the rest, rescheduled with `mode`.
 */
export async function payInstallment(
  loan: Loan,
  row: LoanInstallment,
  data: { installments: LoanInstallment[]; transactions: Transaction[] },
  fields: InstallmentPaymentFields,
  mode: ExtraMode = 'shorten',
): Promise<void> {
  const type = loan.direction === 'borrowed' ? 'expense' : 'income'
  const plan = installmentPaymentPlan(row, fields.amount)
  const now = new Date().toISOString()

  if (plan.kind === 'partial') {
    const record = draftTransaction({ ...fields, type, notes: fields.notes || `Pago parcial ${loan.name}`, loan_extra_id: loan.uuid })
    const replaced = { ...row, status: 'superseded' as const, replaced_by: record.uuid, updated_at: now }
    const rest = newRecord<LoanInstallment>({ ...plan.rest, loan_id: loan.uuid, status: 'scheduled', created_by: record.uuid })
    await recordWithInstallments(record, [replaced, rest])
    announceSaved('Pago parcial guardado', [record])
    return
  }

  const payment = draftTransaction({ ...fields, type, amount: plan.kind === 'extra' ? plan.installment : fields.amount, loan_installment_id: row.uuid })
  if (plan.kind === 'exact') {
    await recordManyWithInstallments([payment], [])
    announceSaved(loan.direction === 'borrowed' ? 'Pago guardado' : 'Cobro guardado', [payment])
    return
  }
  const extra = draftTransaction({ ...fields, type, amount: plan.extra, notes: `Abono extra ${loan.name}`, loan_extra_id: loan.uuid })
  const schedule = planExtraPayment(loan, data.installments, [...data.transactions, payment], plan.extra, mode)
  const replaced = schedule.replaced.map((open) => ({ ...open, status: 'superseded' as const, replaced_by: extra.uuid, updated_at: now }))
  const created = schedule.rows.map((next) => newRecord<LoanInstallment>({ ...next, loan_id: loan.uuid, status: 'scheduled', created_by: extra.uuid }))
  await recordManyWithInstallments([payment, extra], [...replaced, ...created])
  announceSaved('Cuota y abono extra guardados', [payment, extra])
}
