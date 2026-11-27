import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { closeDb, DB_VERSION, getAll, newRecord, openDb, putMany } from './db'
import { deleteTransaction, draftTransaction, recordLoan, recordTransaction, recordWithBucketMoves, saveTransaction } from './ledger'
import type { Account, BucketMove, Item, Loan, LoanInstallment, Transaction, TransactionLine } from './types'

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}

beforeEach(async () => {
  await closeDb()
  await deleteDatabase('guanabana')
})
afterEach(closeDb)

async function bank(): Promise<Account> {
  const record = newRecord<Account>({ name: 'Banco', type: 'checking', currency: 'MXN', current_balance: 1000, opening_balance: 1000, balance_date: '2026-01-01' })
  await putMany('accounts', [record])
  return record
}

const item = (name: string) => newRecord<Item>({ name, normalized_name: name, default_unit: 'pza', category_id: null })
const line = (transactionId: string, itemId: string) =>
  newRecord<TransactionLine>({ transaction_id: transactionId, item_id: itemId, place_id: null, date: '2026-01-02', qty: 1, unit: 'pza', unit_price: 10, line_total: 10, currency: 'MXN' })

describe('schema upgrade', () => {
  test('a v5 database gains the ledger indexes and keeps its rows', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('guanabana', 5)
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('transactions', { keyPath: 'uuid' })
        store.createIndex('updated_at', 'updated_at')
        store.put({ uuid: 'old', updated_at: 'x', type: 'income', amount: 1 })
      }
      request.onsuccess = () => {
        request.result.close()
        resolve()
      }
      request.onerror = () => reject(request.error)
    })

    const db = await openDb()
    expect(db.version).toBe(DB_VERSION)
    const tx = db.transaction(['transactions', 'transaction_lines', 'bucket_moves', 'loan_installments'])
    expect([...tx.objectStore('transactions').indexNames]).toContain('loan_extra_id')
    expect([...tx.objectStore('transaction_lines').indexNames]).toEqual(expect.arrayContaining(['transaction_id', 'item_id']))
    expect([...tx.objectStore('bucket_moves').indexNames]).toContain('tx_id')
    expect([...tx.objectStore('loan_installments').indexNames]).toEqual(expect.arrayContaining(['loan_id', 'created_by', 'replaced_by']))
    expect((await getAll<Transaction>('transactions')).map((row) => row.uuid)).toEqual(['old'])
  })
})

describe('indexed ledger lookups', () => {
  test('replacing lines drops items no other line uses', async () => {
    const account = await bank()
    const [milk, eggs, bread] = [item('leche'), item('huevo'), item('pan')]
    const fields = { type: 'expense' as const, amount: 20, date: '2026-01-02', account_id: account.uuid }

    const otherId = await saveTransaction(undefined, fields, (id) => ({ lines: [line(id, bread.uuid)], items: [bread], places: [] }))
    const id = await saveTransaction(undefined, fields, (txId) => ({ lines: [line(txId, milk.uuid), line(txId, bread.uuid)], items: [milk], places: [] }))
    const saved = (await getAll<Transaction>('transactions')).find((row) => row.uuid === id)!
    await saveTransaction(saved, fields, (txId) => ({ lines: [line(txId, eggs.uuid)], items: [eggs], places: [] }))

    const names = (await getAll<Item>('items')).map((row) => row.name).sort()
    expect(names).toEqual(['huevo', 'pan'])
    expect((await getAll<TransactionLine>('transaction_lines')).filter((row) => row.transaction_id === otherId)).toHaveLength(1)
  })

  test('deleting a movement reverses only its own bucket moves', async () => {
    const account = await bank()
    const mine = draftTransaction({ type: 'expense', amount: 50, date: '2026-01-02', account_id: account.uuid })
    const other = draftTransaction({ type: 'expense', amount: 10, date: '2026-01-02', account_id: account.uuid })
    const move = (txId: string, amount: number) => newRecord<BucketMove>({ bucket_id: 'b', amount, date: '2026-01-02', reason: '', source: 'manual', tx_id: txId })
    await recordWithBucketMoves(mine, [move(mine.uuid, -50)])
    await recordWithBucketMoves(other, [move(other.uuid, -10)])

    await deleteTransaction(mine)
    const reversals = (await getAll<BucketMove>('bucket_moves')).filter((row) => row.reverses_id)
    expect(reversals.map((row) => row.amount)).toEqual([50])
  })

  test('paying the last installment marks the loan paid, and undoing it reopens it', async () => {
    const account = await bank()
    const loan = newRecord<Loan>({
      name: 'Préstamo',
      direction: 'borrowed',
      lender_label: 'Banco',
      principal: 100,
      currency: 'MXN',
      interest: 'none',
      rate_annual: null,
      installment_amount: 100,
      frequency: 'monthly',
      first_due_date: '2026-02-01',
      installment_count: 1,
      pay_from_account_id: account.uuid,
      status: 'active',
    })
    const installment = newRecord<LoanInstallment>({ loan_id: loan.uuid, due_date: '2026-02-01', amount: 100, principal_part: 100, interest_part: 0, status: 'scheduled' })
    await recordLoan(loan, [installment])

    const payment = draftTransaction({ type: 'expense', amount: 100, date: '2026-02-01', account_id: account.uuid, loan_installment_id: installment.uuid })
    await recordTransaction(payment)
    expect((await getAll<Loan>('loans'))[0].status).toBe('paid')

    await deleteTransaction(payment)
    expect((await getAll<Loan>('loans'))[0].status).toBe('active')
  })
})
