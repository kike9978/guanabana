import { balanceEffects } from '../lib/ledger'
import { openRuleMoves } from '../lib/incomeRules'
import { loanStatusAfterPayment, summarizeLoan } from '../lib/loans'
import { todayIso } from '../lib/dates'
import { roundMoney } from '../lib/money'
import { complete, newRecord, notifyChange, openDb, settle, type StoreName } from './db'
import type { Account, BucketMove, CreditCard, Item, Loan, LoanInstallment, Place, PlanItem, Transaction, TransactionLine } from './types'

const LEDGER_STORES: StoreName[] = [
  'transactions',
  'accounts',
  'credit_cards',
  'loans',
  'loan_installments',
  'bucket_moves',
  'transaction_lines',
  'items',
  'places',
  'plan_items',
]

export class LedgerBlockedError extends Error {}

/** The movement was changed or removed elsewhere (another tab, a double tap) after the caller read it. */
export class LedgerConflictError extends Error {}

/** The full set of lines for the transaction being put, plus any items and places they introduce. */
export interface LineWrite {
  lines: TransactionLine[]
  items: Item[]
  places: Place[]
}

interface LedgerChange {
  /** An edit that also takes back the savings-rule moves the income caused, so the rule can be applied again. */
  reverseRuleMoves?: boolean
  /** Movements removed along with the main change (rule transfers of an income, payments of a deleted loan). */
  cascade?: Transaction[]
  /** Movements stored again as given, with no balance effect: only their links change. */
  relink?: Transaction[]
  remove?: Transaction
  put?: Transaction
  putMany?: Transaction[]
  installments?: LoanInstallment[]
  loan?: Loan
  dropLoan?: { loanId: string; installmentIds: string[] }
  bucketMoves?: BucketMove[]
  lines?: LineWrite
  planItems?: PlanItem[]
}

/** Rows of `store` whose indexed `field` equals `value`. Reads run after the requests already queued, so they see them. */
function byIndex<T>(tx: IDBTransaction, store: StoreName, field: string, value: string): Promise<T[]> {
  return settle(tx.objectStore(store).index(field).getAll(value)) as Promise<T[]>
}

function countByIndex(tx: IDBTransaction, store: StoreName, field: string, value: string): Promise<number> {
  return settle(tx.objectStore(store).index(field).count(value))
}

/** Replaces a transaction's lines, and drops items left with no line so price history keeps no ghost rows. */
async function writeLines(tx: IDBTransaction, change: LedgerChange): Promise<void> {
  const replacing = change.remove && (!change.put || change.lines)
  if (!replacing && !change.lines) return
  const lineStore = tx.objectStore('transaction_lines')
  const dropped = replacing ? await byIndex<TransactionLine>(tx, 'transaction_lines', 'transaction_id', change.remove!.uuid) : []
  for (const line of dropped) lineStore.delete(line.uuid)
  for (const place of change.lines?.places ?? []) tx.objectStore('places').put(place)
  for (const item of change.lines?.items ?? []) tx.objectStore('items').put(item)
  for (const line of change.lines?.lines ?? []) lineStore.put(line)

  for (const itemId of new Set(dropped.map((line) => line.item_id))) {
    if ((await countByIndex(tx, 'transaction_lines', 'item_id', itemId)) === 0) tx.objectStore('items').delete(itemId)
  }
}

/**
 * A movement owns the apartado moves it caused: the ones it funded (`tx_id`) and, for an income, the savings-rule
 * moves it triggered (`income_tx_id`). Removing it appends one reversing move for each; history is never deleted.
 */
async function reverseLinkedMoves(tx: IDBTransaction, record: Transaction, only?: 'rules'): Promise<void> {
  const store = tx.objectStore('bucket_moves')
  const funded = only === 'rules' ? [] : await byIndex<BucketMove>(tx, 'bucket_moves', 'tx_id', record.uuid)
  const rules = openRuleMoves(await byIndex<BucketMove>(tx, 'bucket_moves', 'income_tx_id', record.uuid))
  // A rule move can also be funded by a transfer. Whichever of the two is removed first reverses it; the other skips it.
  const incomes = [...new Set(funded.map((move) => move.income_tx_id).filter((id): id is string => Boolean(id)))]
  const siblings = (await Promise.all(incomes.map((id) => byIndex<BucketMove>(tx, 'bucket_moves', 'income_tx_id', id)))).flat()
  const reversed = new Set(siblings.map((move) => move.reverses_id).filter(Boolean))
  const open = funded.filter((move) => !reversed.has(move.uuid))
  const moves = [...new Map([...open, ...rules].map((move) => [move.uuid, move])).values()]
  const date = todayIso()
  for (const move of moves) {
    store.put(
      newRecord<BucketMove>({
        bucket_id: move.bucket_id,
        amount: -move.amount,
        reason:
          only === 'rules'
            ? 'Se corrigió el ingreso'
            : record.type === 'transfer'
              ? 'Se eliminó la transferencia'
              : record.type === 'income'
                ? 'Se eliminó el ingreso'
                : 'Se eliminó el movimiento',
        source: move.source,
        date,
        // A rule reversal stays linked to its income, so a later edit or delete never reverses the same move twice.
        income_tx_id: move.income_tx_id ?? null,
        reverses_id: move.uuid,
      }),
    )
  }
}

async function restoreSchedule(tx: IDBTransaction, extra: Transaction, now: string): Promise<void> {
  const store = tx.objectStore('loan_installments')
  const created = await byIndex<LoanInstallment>(tx, 'loan_installments', 'created_by', extra.uuid)
  const replaced = await byIndex<LoanInstallment>(tx, 'loan_installments', 'replaced_by', extra.uuid)
  if (created.length === 0 && replaced.length === 0) return

  for (const row of created) {
    if ((await countByIndex(tx, 'transactions', 'loan_installment_id', row.uuid)) > 0) {
      throw new LedgerBlockedError('Installments created by this extra payment are already paid')
    }
  }
  for (const row of created) store.delete(row.uuid)
  for (const row of replaced) store.put({ ...row, status: 'scheduled', replaced_by: null, updated_at: now })
}

/** The movements that pay one loan: its installment payments and its abonos. */
async function loanPayments(tx: IDBTransaction, loanId: string, installments: LoanInstallment[]): Promise<Transaction[]> {
  const extras = await byIndex<Transaction>(tx, 'transactions', 'loan_extra_id', loanId)
  const paid = await Promise.all(installments.map((row) => byIndex<Transaction>(tx, 'transactions', 'loan_installment_id', row.uuid)))
  return [...extras, ...paid.flat()]
}

/** A payment that clears what is left marks the loan paid and drops it from the timeline. Undoing that payment reopens it. */
async function refreshPaidLoans(tx: IDBTransaction, change: LedgerChange, now: string): Promise<void> {
  const records = [change.remove, change.put, ...(change.putMany ?? [])].filter((record): record is Transaction => record !== undefined)
  const installmentIds = new Set(records.map((record) => record.loan_installment_id).filter((id): id is string => Boolean(id)))
  const loanIds = new Set(records.map((record) => record.loan_extra_id).filter((id): id is string => Boolean(id)))
  for (const row of change.installments ?? []) loanIds.add(row.loan_id)
  const installmentStore = tx.objectStore('loan_installments')
  for (const id of installmentIds) {
    const row = (await settle(installmentStore.get(id))) as LoanInstallment | undefined
    if (row) loanIds.add(row.loan_id)
  }

  const store = tx.objectStore('loans')
  for (const loanId of loanIds) {
    const loan = (await settle(store.get(loanId))) as Loan | undefined
    if (!loan) continue
    const installments = await byIndex<LoanInstallment>(tx, 'loan_installments', 'loan_id', loanId)
    const remaining = summarizeLoan(loan, installments, await loanPayments(tx, loanId, installments)).remaining
    const status = loanStatusAfterPayment(loan.status, remaining)
    if (status !== loan.status) store.put({ ...loan, status, updated_at: now })
  }
}

function netEffects(
  change: LedgerChange,
  accounts: Account[],
): Map<string, { store: 'accounts' | 'credit_cards'; uuid: string; delta: number }> {
  const net = new Map<string, { store: 'accounts' | 'credit_cards'; uuid: string; delta: number }>()
  const add = (record: Transaction, direction: 1 | -1) => {
    for (const effect of balanceEffects(record, accounts)) {
      const key = `${effect.store}:${effect.uuid}`
      const current = net.get(key) ?? { store: effect.store, uuid: effect.uuid, delta: 0 }
      net.set(key, { ...current, delta: current.delta + direction * effect.delta })
    }
  }
  if (change.remove) add(change.remove, -1)
  for (const record of change.cascade ?? []) add(record, -1)
  if (change.put) add(change.put, 1)
  for (const record of change.putMany ?? []) add(record, 1)
  return net
}

/**
 * The transfers a savings rule wrote for this income (to apartados in a savings account). Taking the rule back
 * takes them back too, so the pesos return to the account the income landed in.
 */
async function ruleTransfers(tx: IDBTransaction, income: Transaction): Promise<Transaction[]> {
  const moves = openRuleMoves(await byIndex<BucketMove>(tx, 'bucket_moves', 'income_tx_id', income.uuid))
  const ids = [...new Set(moves.map((move) => move.tx_id).filter((id): id is string => Boolean(id)))]
  const rows = await Promise.all(ids.map((id) => settle(tx.objectStore('transactions').get(id)) as Promise<Transaction | undefined>))
  return rows.filter((row): row is Transaction => row?.type === 'transfer')
}

/** Field-by-field equality; `updated_at` alone can repeat within one millisecond. */
function sameRecord(a: Transaction, b: Transaction): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Transaction>
  for (const key of keys) {
    if (JSON.stringify(a[key] ?? null) !== JSON.stringify(b[key] ?? null)) return false
  }
  return true
}

/**
 * Swaps the caller's copy of the row being replaced for the one actually stored, so balances reverse what was
 * really applied. A row already gone makes a delete a no-op; a row changed since the caller read it blocks an edit.
 */
async function resolveRemoved(tx: IDBTransaction, change: LedgerChange): Promise<LedgerChange | null> {
  if (!change.remove) return change
  const stored = (await settle(tx.objectStore('transactions').get(change.remove.uuid))) as Transaction | undefined
  const editing = change.put?.uuid === change.remove.uuid
  if (!stored) {
    if (editing) throw new LedgerConflictError('The movement no longer exists')
    return change.put || change.putMany?.length || change.dropLoan || change.loan ? { ...change, remove: undefined } : null
  }
  if (editing && !sameRecord(stored, change.remove)) throw new LedgerConflictError('The movement changed since it was opened')
  return { ...change, remove: stored }
}

async function applyLedger(requested: LedgerChange): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(LEDGER_STORES, 'readwrite')
  const done = complete(tx)
  const now = new Date().toISOString()

  try {
    const resolved = await resolveRemoved(tx, requested)
    if (!resolved) {
      tx.abort()
      await done.catch(() => undefined)
      return
    }
    const undoingRule = resolved.remove?.type === 'income' && (!resolved.put || resolved.reverseRuleMoves)
    // Cascaded rows are re-read, so balances reverse what is actually stored; one already gone is skipped.
    const stored = await Promise.all(
      (resolved.cascade ?? []).map((row) => settle(tx.objectStore('transactions').get(row.uuid)) as Promise<Transaction | undefined>),
    )
    const cascade = [...stored.filter((row): row is Transaction => row !== undefined), ...(undoingRule ? await ruleTransfers(tx, resolved.remove!) : [])]
    const change = { ...resolved, cascade }
    const accounts = (await settle(tx.objectStore('accounts').getAll())) as Account[]
    const effects = netEffects(change, accounts)
    for (const effect of effects.values()) {
      const delta = roundMoney(effect.delta)
      if (delta === 0) continue
      const store = tx.objectStore(effect.store)
      const current = (await settle(store.get(effect.uuid))) as Account | CreditCard | undefined
      if (!current) throw new Error(`Missing ${effect.store} ${effect.uuid}`)
      store.put({ ...current, current_balance: roundMoney(current.current_balance + delta), updated_at: now })
    }

    const transactions = tx.objectStore('transactions')
    if (change.remove && !change.put && change.remove.loan_extra_id) await restoreSchedule(tx, change.remove, now)
    if (change.remove && !change.put) await reverseLinkedMoves(tx, change.remove)
    else if (change.remove && change.reverseRuleMoves) await reverseLinkedMoves(tx, change.remove, 'rules')
    if (change.remove && change.remove.uuid !== change.put?.uuid) transactions.delete(change.remove.uuid)
    for (const record of change.cascade ?? []) transactions.delete(record.uuid)
    for (const record of change.relink ?? []) {
      const current = (await settle(transactions.get(record.uuid))) as Transaction | undefined
      if (current) transactions.put({ ...current, loan_installment_id: record.loan_installment_id ?? null, loan_extra_id: record.loan_extra_id ?? null, updated_at: now })
    }
    if (change.put) transactions.put(change.put)
    for (const record of change.putMany ?? []) transactions.put(record)
    if (change.loan) tx.objectStore('loans').put(change.loan)
    for (const row of change.installments ?? []) tx.objectStore('loan_installments').put(row)
    if (change.dropLoan) {
      tx.objectStore('loans').delete(change.dropLoan.loanId)
      for (const uuid of change.dropLoan.installmentIds) tx.objectStore('loan_installments').delete(uuid)
    }
    for (const move of change.bucketMoves ?? []) tx.objectStore('bucket_moves').put(move)
    for (const item of change.planItems ?? []) tx.objectStore('plan_items').put(item)
    await writeLines(tx, change)
    await refreshPaidLoans(tx, change, now)
  } catch (error) {
    try {
      tx.abort()
    } catch {
      // Already aborted by the failing request.
    }
    await done.catch(() => undefined)
    throw error
  }

  await done
  for (const store of LEDGER_STORES) notifyChange(store)
}

type DraftFields = Pick<Transaction, 'type' | 'amount' | 'date'> & Partial<Omit<Transaction, 'uuid' | 'updated_at'>>

export function draftTransaction(fields: DraftFields): Transaction {
  return newRecord<Transaction>({
    currency: 'MXN',
    account_id: null,
    to_account_id: null,
    cc_id: null,
    category_id: null,
    place_id: null,
    payment_method: null,
    notes: '',
    source: 'manual',
    ...fields,
  })
}

export function recordTransaction(record: Transaction): Promise<void> {
  return applyLedger({ put: record })
}

/** Several movements and their balance changes, in one write. */
export function recordTransactions(records: Transaction[]): Promise<void> {
  return applyLedger({ putMany: records })
}

export interface SaveOptions {
  /** Editing an income: also reverse the savings-rule moves it caused. */
  reverseRuleMoves?: boolean
}

export function updateTransaction(previous: Transaction, next: Transaction, lines?: LineWrite, options: SaveOptions = {}): Promise<void> {
  return applyLedger({
    remove: previous,
    put: { ...next, uuid: previous.uuid, updated_at: new Date().toISOString() },
    lines,
    reverseRuleMoves: options.reverseRuleMoves,
  })
}

/** With `buildLines`, the transaction's lines are replaced in the same write. Without it, lines stay as they are. */
/** A save the user can take back right away: the shell shows it with Deshacer. */
export interface SavedEvent {
  message: string
  undo: () => Promise<void>
}

const savedListeners = new Set<(event: SavedEvent) => void>()

export function onSaved(listener: (event: SavedEvent) => void): () => void {
  savedListeners.add(listener)
  return () => savedListeners.delete(listener)
}

const SAVED_LABEL: Record<Transaction['type'], string> = {
  expense: 'Gasto guardado',
  income: 'Ingreso guardado',
  transfer: 'Transferencia guardada',
  cc_payment: 'Pago guardado',
  adjustment: 'Ajuste guardado',
}

function announce(event: SavedEvent): void {
  for (const listener of savedListeners) listener(event)
}

/**
 * Offers Deshacer for a save of several movements: they are deleted newest first, so an abono extra restores its
 * schedule before the payment it followed goes. `looseMoves` are apartado moves no movement owns (a draw from an
 * apartado in bank or cash); they get one reversing move each.
 */
export function announceSaved(message: string, records: Transaction[], looseMoves: BucketMove[] = []): void {
  announce({
    message,
    undo: async () => {
      for (const record of [...records].reverse()) await deleteTransaction(record)
      if (looseMoves.length === 0) return
      const date = todayIso()
      await applyLedger({
        bucketMoves: looseMoves.map((move) =>
          newRecord<BucketMove>({
            bucket_id: move.bucket_id,
            amount: -move.amount,
            reason: 'Se deshizo el pago',
            source: move.source,
            date,
            income_tx_id: null,
            reverses_id: move.uuid,
            plan_item_id: move.plan_item_id ?? null,
          }),
        ),
      })
    },
  })
}

export async function saveTransaction(
  editing: Transaction | undefined,
  fields: DraftFields,
  buildLines?: (transactionId: string) => LineWrite,
  options: SaveOptions = {},
): Promise<string> {
  if (editing) {
    const lines = buildLines?.(editing.uuid)
    const saved: Transaction = { ...editing, ...fields, uuid: editing.uuid, updated_at: new Date().toISOString() }
    await applyLedger({ remove: editing, put: saved, lines, reverseRuleMoves: options.reverseRuleMoves })
    // Undo puts the old row back. Not offered when lines or rule moves changed too: those don't come back with it.
    if (!lines && !options.reverseRuleMoves) {
      announce({
        message: 'Cambios guardados',
        undo: () => applyLedger({ remove: saved, put: { ...editing, updated_at: new Date().toISOString() } }),
      })
    }
    return editing.uuid
  }
  const record = draftTransaction(fields)
  await applyLedger({ put: record, lines: buildLines?.(record.uuid) })
  announce({
    message: record.type === 'expense' && record.amount < 0 ? 'Reembolso guardado' : SAVED_LABEL[record.type],
    undo: () => deleteTransaction(record),
  })
  return record.uuid
}

export function deleteTransaction(record: Transaction): Promise<void> {
  return applyLedger({ remove: record })
}

export function recordWithInstallments(record: Transaction, installments: LoanInstallment[]): Promise<void> {
  return applyLedger({ put: record, installments })
}

/** Several movements and the installment rows they change, in one write. */
export function recordManyWithInstallments(records: Transaction[], installments: LoanInstallment[]): Promise<void> {
  return applyLedger({ putMany: records, installments })
}

/** A new loan and its schedule; for lent money, also the expense that hands it over. */
export function recordLoan(loan: Loan, installments: LoanInstallment[], disbursement?: Transaction): Promise<void> {
  return applyLedger({ loan, installments, put: disbursement })
}

/** Deletes a loan and its schedule. With `disbursement`, that expense goes too and its balance comes back. */
/**
 * Deletes a loan and its schedule. With `disbursement`, that expense goes too and its balance comes back. Its payments
 * are either deleted (their money comes back) or kept as plain movements with the loan links cleared.
 */
export function removeLoan(
  loan: Loan,
  installmentIds: string[],
  disbursement?: Transaction,
  payments: { action: 'delete' | 'keep'; rows: Transaction[] } = { action: 'keep', rows: [] },
): Promise<void> {
  return applyLedger({
    dropLoan: { loanId: loan.uuid, installmentIds },
    remove: disbursement,
    cascade: payments.action === 'delete' ? payments.rows : [],
    relink: payments.action === 'keep' ? payments.rows.map((row) => ({ ...row, loan_installment_id: null, loan_extra_id: null })) : [],
  })
}

export function recordWithBucketMoves(record: Transaction, bucketMoves: BucketMove[]): Promise<void> {
  return applyLedger({ put: record, bucketMoves })
}

/** Movements, apartado moves, and wish links built elsewhere, saved as one write. */
export interface LedgerBatch {
  records: Transaction[]
  moves: BucketMove[]
  planItems?: PlanItem[]
}

export function recordBatch(batch: LedgerBatch): Promise<void> {
  return applyLedger({ putMany: batch.records, bucketMoves: batch.moves, planItems: batch.planItems })
}

/** Several movements and the apartado moves they carry, in one write. */
export function recordManyWithBucketMoves(records: Transaction[], bucketMoves: BucketMove[]): Promise<void> {
  return applyLedger({ putMany: records, bucketMoves })
}

/** A wish bought: its expense, any transfers out of Ahorro apartados, the draws, and the wish's link, in one write. */
export function recordPlanPurchase(records: Transaction[], bucketMoves: BucketMove[], item: PlanItem): Promise<void> {
  return applyLedger({ putMany: records, bucketMoves, planItems: [item] })
}

/** Copy for a failed save. A conflict means the form is out of date, so retrying it would fail the same way. */
export function saveErrorMessage(cause: unknown): string {
  return cause instanceof LedgerConflictError
    ? 'Este movimiento cambió o se eliminó en otra ventana. Vuelve a abrirlo para editarlo.'
    : 'No se pudo guardar. Intenta de nuevo.'
}
