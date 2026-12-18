import type { AddPrefill, AddType } from '../app/navigation'
import type { RecurringItem, RecurringOverride } from '../db/types'
import type { MoneyData } from '../db/useMoneyData'
import { billOccurrenceRemaining, isBillOccurrenceDone, itemOccurrences, occurrenceAmount, overrideIndex } from './cycle'
import { dateToIso, daysBetween, isoToDate } from './dates'
import { formatMoney } from './format'
import { paidInstallmentIds } from './loans'
import { msiPendingByCard } from './msi'
import { nextPayments, overdueCardPayments } from './statement'
import { cardEvents } from './upcoming'

export type TimelineKind = 'cc_due' | 'cc_statement' | 'bill' | 'income' | 'loan' | 'loan_receivable'

export interface TimelineEvent {
  key: string
  date: Date
  label: string
  amount: number | null
  kind: TimelineKind
  paid: boolean
  action?: { type: AddType; prefill: AddPrefill }
  /** Bills and income: the item behind the event, so one occurrence can be adjusted. */
  recurring?: { item: RecurringItem; occurrence: string; override?: RecurringOverride }
}

export function timeline(data: MoneyData, from: Date, to: Date): TimelineEvent[] {
  const events: TimelineEvent[] = []
  const recordedIncome = new Set(
    data.transactions
      .filter((tx) => tx.type === 'income' && tx.recurring_id && tx.occurrence)
      .map((tx) => `${tx.recurring_id}|${tx.occurrence}`),
  )

  const now = new Date()
  const payments = nextPayments(data.cards, data.transactions, now)
  const payAction = (ccId: string, amount: number | null) => ({
    type: 'cc_payment' as const,
    prefill: { cc_id: ccId, ...(amount !== null && amount > 0 ? { amount } : {}) },
  })
  const activeCards = data.cards.filter((card) => !card.archived)
  const msiPending = msiPendingByCard(data.transactions, activeCards, now)
  for (const event of cardEvents(activeCards, from, daysBetween(from, to) - 1, payments, msiPending)) {
    if (event.date >= to) continue
    const ccId = event.key.slice(0, event.key.lastIndexOf('-'))
    events.push({ ...event, paid: false, ...(event.kind === 'cc_due' ? { action: payAction(ccId, event.amount) } : {}) })
  }
  // A missed card payment stays listed, in amber, until the statement is paid.
  for (const missed of overdueCardPayments(activeCards, data.transactions, now)) {
    if (missed.due < from || missed.due >= to) continue
    const sameDay = events.findIndex((event) => event.key === `${missed.card.uuid}-due` && dateToIso(event.date) === dateToIso(missed.due))
    if (sameDay >= 0) events.splice(sameDay, 1)
    events.push({
      key: `${missed.card.uuid}-overdue`,
      date: missed.due,
      label: `Pago ${missed.card.name}`,
      amount: missed.amount,
      kind: 'cc_due',
      paid: false,
      action: payAction(missed.card.uuid, missed.amount),
    })
  }

  const adjusted = overrideIndex(data.overrides)
  for (const item of data.recurring.filter((r) => r.active)) {
    for (const date of itemOccurrences(item, from, to)) {
      const occurrence = dateToIso(date)
      if (occurrence < item.start_date) continue
      const isBill = item.type === 'bill'
      const override = adjusted.get(`${item.uuid}|${occurrence}`)
      const reserved = occurrenceAmount(item, occurrence, adjusted)
      const remaining = isBill ? billOccurrenceRemaining(item, occurrence, data.transactions, adjusted) : reserved
      const amount = isBill ? remaining : reserved
      const paid = isBill
        ? isBillOccurrenceDone(item.uuid, occurrence, adjusted)
        : recordedIncome.has(`${item.uuid}|${occurrence}`)
      const prefillAmount = isBill
        ? remaining !== null && remaining > 0
          ? remaining
          : undefined
        : (reserved ?? undefined)
      events.push({
        key: `${item.uuid}-${occurrence}`,
        date,
        label: item.name,
        amount,
        kind: isBill ? 'bill' : 'income',
        paid,
        recurring: { item, occurrence, override },
        action: paid
          ? undefined
          : {
              type: isBill ? 'expense' : 'income',
              prefill: {
                amount: prefillAmount ?? undefined,
                account_id: item.account_id,
                cc_id: isBill ? (item.cc_id ?? null) : null,
                category_id: item.category_id,
                notes: item.name,
                recurring_id: item.uuid,
                occurrence,
              },
            },
      })
    }
  }

  const paid = paidInstallmentIds(data.transactions)
  const loans = new Map(data.loans.filter((loan) => loan.status === 'active').map((loan) => [loan.uuid, loan]))
  const fromIso = dateToIso(from)
  const toIso = dateToIso(to)
  const lastDue = new Map<string, string>()
  for (const row of data.installments) {
    if (row.status === 'scheduled' && row.due_date > (lastDue.get(row.loan_id) ?? '')) lastDue.set(row.loan_id, row.due_date)
  }
  for (const row of data.installments) {
    const loan = loans.get(row.loan_id)
    if (!loan || row.status !== 'scheduled' || row.due_date < fromIso || row.due_date >= toIso) continue
    const borrowed = loan.direction === 'borrowed'
    const last = lastDue.get(loan.uuid) === row.due_date
    events.push({
      key: row.uuid,
      date: isoToDate(row.due_date),
      label: `${borrowed ? (last ? 'Última cuota' : 'Cuota') : last ? 'Último cobro' : 'Cobro'} ${loan.name}`,
      amount: row.amount,
      kind: borrowed ? 'loan' : 'loan_receivable',
      paid: paid.has(row.uuid),
      action: {
        type: borrowed ? 'expense' : 'income',
        prefill: {
          amount: row.amount,
          account_id: loan.pay_from_account_id,
          category_key: borrowed ? 'loan_payment' : 'loan_repayment',
          notes: `Cuota ${loan.name}`,
          loan_installment_id: row.uuid,
        },
      },
    })
  }

  return events.sort((a, b) => a.date.getTime() - b.date.getTime())
}

/**
 * Adjusted amounts can be set on an unregistered bill or income that is still ahead. An overdue bill can be
 * adjusted too, so one that was never charged can be set to 0 instead of staying reserved.
 */
export function canAdjust(event: TimelineEvent, today: Date): boolean {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  return event.recurring !== undefined && !event.paid && (event.date >= start || event.kind === 'bill')
}

export function adjustLabel(event: TimelineEvent): string {
  return event.kind === 'income' ? 'Ajustar este ingreso' : 'Ajustar este pago'
}

export function adjustedNote(event: TimelineEvent): string | null {
  if (!event.recurring) return null
  const { item, override } = event.recurring
  const reserved = override?.amount ?? item.amount
  if (event.kind === 'bill' && !event.paid && reserved !== null && event.amount !== null && event.amount < reserved) {
    return event.amount === 0 ? `cubierto · ${formatMoney(reserved, 'MXN')}` : `restante · ${formatMoney(reserved, 'MXN')}`
  }
  if (!override) return null
  if (event.amount === 0) return event.kind === 'income' ? 'Sin ingreso este periodo' : 'Sin cargo este periodo'
  const usual = item.amount
  return `normalmente ${usual === null ? '—' : formatMoney(usual, 'MXN')}`
}

export function groupByDay(events: TimelineEvent[]): Map<number, TimelineEvent[]> {
  const byDay = new Map<number, TimelineEvent[]>()
  for (const event of events) {
    const day = event.date.getDate()
    byDay.set(day, [...(byDay.get(day) ?? []), event])
  }
  return byDay
}
