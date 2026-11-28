import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { closeDb, DB_VERSION, getAll, newRecord, openDb, putMany } from './db'
import { deleteTransaction, draftTransaction, onSaved, type SavedEvent, recordLoan, recordTransaction, recordWithBucketMoves, saveTransaction } from './ledger'
import { ruleMoves } from '../lib/incomeRules'
import { applyIncomeRule } from './buckets'
import { deleteLoan, loanPaymentRows, payInstallment } from './commitments'
import { summarizeLoan } from '../lib/loans'
import type { Account, BucketMove, SavingsBucket, Item, Loan, LoanInstallment, Transaction, TransactionLine } from './types'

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
    expect([...tx.objectStore('bucket_moves').indexNames]).toEqual(expect.arrayContaining(['tx_id', 'income_tx_id']))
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

  test('deleting an income reverses the savings-rule moves it caused', async () => {
    const account = await bank()
    const income = draftTransaction({ type: 'income', amount: 20000, date: '2026-01-15', account_id: account.uuid })
    await recordTransaction(income)
    const rule = (bucket: string, amount: number) =>
      newRecord<BucketMove>({ bucket_id: bucket, amount, date: '2026-01-15', reason: '', source: 'second_income', income_tx_id: income.uuid })
    await putMany('bucket_moves', [rule('retiro', 4000), rule('viajes', 5000)])

    await deleteTransaction(income)
    const rows = await getAll<BucketMove>('bucket_moves')
    const net = (bucket: string) => rows.filter((row) => row.bucket_id === bucket).reduce((sum, row) => sum + row.amount, 0)
    expect([net('retiro'), net('viajes')]).toEqual([0, 0])
  })

  test('editing an income can take back its rule moves once, and a later delete does not reverse them again', async () => {
    const account = await bank()
    const income = draftTransaction({ type: 'income', amount: 20000, date: '2026-01-15', account_id: account.uuid })
    await recordTransaction(income)
    await putMany('bucket_moves', [
      newRecord<BucketMove>({ bucket_id: 'retiro', amount: 4000, date: '2026-01-15', reason: '', source: 'second_income', income_tx_id: income.uuid }),
    ])

    await saveTransaction(income, { type: 'income', amount: 2000, date: '2026-01-15', account_id: account.uuid }, undefined, { reverseRuleMoves: true })
    let rows = await getAll<BucketMove>('bucket_moves')
    expect(rows.reduce((sum, row) => sum + row.amount, 0)).toBe(0)
    expect(ruleMoves(income.uuid, rows)).toEqual([])

    const edited = (await getAll<Transaction>('transactions')).find((row) => row.uuid === income.uuid)!
    await deleteTransaction(edited)
    rows = await getAll<BucketMove>('bucket_moves')
    expect(rows.reduce((sum, row) => sum + row.amount, 0)).toBe(0)
    expect(rows).toHaveLength(2)
  })

  test('a rule into an apartado held in a savings account transfers the money, and undoing it reverses once', async () => {
    const account = await bank()
    const savings = newRecord<Account>({ name: 'Inversión', type: 'savings', currency: 'MXN', current_balance: 0, opening_balance: 0, balance_date: '2026-01-01' })
    await putMany('accounts', [savings])
    const retiro = newRecord<SavingsBucket>({ name: 'Retiro', rule_type: 'retirement', target: null, account_id: savings.uuid })
    const income = draftTransaction({ type: 'income', amount: 20000, date: '2026-01-15', account_id: account.uuid })
    await recordTransaction(income)

    await applyIncomeRule({
      source: 'second_income',
      incomeTxId: income.uuid,
      incomeAccount: account,
      accounts: [account, savings],
      reconcile: null,
      moves: [{ bucket: retiro, amount: 4000, reason: 'Retiro' }],
    })
    const balances = async () => Object.fromEntries((await getAll<Account>('accounts')).map((row) => [row.name, row.current_balance]))
    expect(await balances()).toEqual({ Banco: 17000, Inversión: 4000 })
    const transfer = (await getAll<Transaction>('transactions')).find((row) => row.type === 'transfer')!
    const [move] = await getAll<BucketMove>('bucket_moves')
    expect([move.tx_id, move.income_tx_id]).toEqual([transfer.uuid, income.uuid])

    await deleteTransaction(transfer)
    await deleteTransaction((await getAll<Transaction>('transactions')).find((row) => row.uuid === income.uuid)!)
    const moves = await getAll<BucketMove>('bucket_moves')
    expect(moves.reduce((sum, row) => sum + row.amount, 0)).toBe(0)
    expect(moves).toHaveLength(2)
  })

  test('deleting or correcting an income takes back the transfers its rule wrote', async () => {
    const account = await bank()
    const savings = newRecord<Account>({ name: 'Inversión', type: 'savings', currency: 'MXN', current_balance: 0, opening_balance: 0, balance_date: '2026-01-01' })
    await putMany('accounts', [savings])
    const retiro = newRecord<SavingsBucket>({ name: 'Retiro', rule_type: 'retirement', target: null, account_id: savings.uuid })
    const balances = async () => Object.fromEntries((await getAll<Account>('accounts')).map((row) => [row.name, row.current_balance]))
    const apply = (incomeTxId: string) =>
      applyIncomeRule({ source: 'second_income', incomeTxId, incomeAccount: account, accounts: [account, savings], reconcile: null, moves: [{ bucket: retiro, amount: 4000, reason: 'Retiro' }] })

    const income = draftTransaction({ type: 'income', amount: 20000, date: '2026-01-15', account_id: account.uuid })
    await recordTransaction(income)
    await apply(income.uuid)
    await saveTransaction(income, { type: 'income', amount: 10000, date: '2026-01-15', account_id: account.uuid }, undefined, { reverseRuleMoves: true })
    expect(await balances()).toEqual({ Banco: 11000, Inversión: 0 })
    expect((await getAll<Transaction>('transactions')).map((row) => row.type)).toEqual(['income'])

    const edited = (await getAll<Transaction>('transactions'))[0]
    await apply(edited.uuid)
    expect(await balances()).toEqual({ Banco: 7000, Inversión: 4000 })
    await deleteTransaction((await getAll<Transaction>('transactions')).find((row) => row.type === 'income')!)
    expect(await balances()).toEqual({ Banco: 1000, Inversión: 0 })
    expect(await getAll<Transaction>('transactions')).toEqual([])
    expect((await getAll<BucketMove>('bucket_moves')).reduce((sum, row) => sum + row.amount, 0)).toBe(0)
  })

  test('a partial installment payment leaves the rest open, and deleting it brings the installment back', async () => {
    const account = await bank()
    const loan = newRecord<Loan>({
      name: 'Tío', direction: 'borrowed', lender_label: 'Tío', principal: 4000, currency: 'MXN', interest: 'none', rate_annual: null,
      installment_amount: 2000, frequency: 'monthly', first_due_date: '2026-02-01', installment_count: 2, pay_from_account_id: account.uuid, status: 'active',
    })
    const rows = ['2026-02-01', '2026-03-01'].map((due_date) =>
      newRecord<LoanInstallment>({ loan_id: loan.uuid, due_date, amount: 2000, principal_part: 2000, interest_part: 0, status: 'scheduled' }))
    await recordLoan(loan, rows)
    const fields = { date: '2026-02-01', account_id: account.uuid, cc_id: null, payment_method: 'bank' as const, category_id: null, notes: '' }
    const state = async () => ({ installments: await getAll<LoanInstallment>('loan_installments'), transactions: await getAll<Transaction>('transactions') })

    await payInstallment(loan, rows[0], await state(), { ...fields, amount: 500 })
    let now = await state()
    expect(summarizeLoan(loan, now.installments, now.transactions).remaining).toBe(3500)
    const open = now.installments.filter((row) => row.status === 'scheduled').map((row) => [row.due_date, row.amount])
    expect(open).toEqual(expect.arrayContaining([['2026-02-01', 1500], ['2026-03-01', 2000]]))

    await deleteTransaction(now.transactions[0])
    now = await state()
    expect(now.installments.filter((row) => row.status === 'scheduled').map((row) => row.amount)).toEqual([2000, 2000])
    expect(summarizeLoan(loan, now.installments, now.transactions).remaining).toBe(4000)

    await payInstallment(loan, rows[0], now, { ...fields, amount: 3000 }, 'shorten')
    now = await state()
    const summary = summarizeLoan(loan, now.installments, now.transactions)
    expect([summary.remaining, summary.installmentsLeft]).toEqual([1000, 1])
    expect(now.installments.find((row) => row.status === 'scheduled' && row.due_date === '2026-03-01')?.amount).toBe(1000)
  })

  test('Deshacer takes back a new movement or an edit', async () => {
    const account = await bank()
    const events: SavedEvent[] = []
    const stop = onSaved((event) => events.push(event))
    const balance = async () => (await getAll<Account>('accounts'))[0].current_balance
    try {
      await saveTransaction(undefined, { type: 'expense', amount: 300, date: '2026-01-02', account_id: account.uuid })
      expect([events[0].message, await balance()]).toEqual(['Gasto guardado', 700])
      await events[0].undo()
      expect([await balance(), (await getAll<Transaction>('transactions')).length]).toEqual([1000, 0])

      const again = await saveTransaction(undefined, { type: 'expense', amount: 300, date: '2026-01-02', account_id: account.uuid })
      const saved = (await getAll<Transaction>('transactions')).find((row) => row.uuid === again)!
      await saveTransaction(saved, { type: 'expense', amount: 500, date: '2026-01-02', account_id: account.uuid })
      expect([events.at(-1)!.message, await balance()]).toEqual(['Cambios guardados', 500])
      await events.at(-1)!.undo()
      expect([await balance(), (await getAll<Transaction>('transactions'))[0].amount]).toEqual([700, 300])
    } finally {
      stop()
    }
  })

  test('Deshacer after a partial or extra installment payment brings the schedule back', async () => {
    const account = await bank()
    const loan = newRecord<Loan>({
      name: 'Tío', direction: 'borrowed', lender_label: 'Tío', principal: 4000, currency: 'MXN', interest: 'none', rate_annual: null,
      installment_amount: 2000, frequency: 'monthly', first_due_date: '2026-02-01', installment_count: 2, pay_from_account_id: account.uuid, status: 'active',
    })
    const rows = ['2026-02-01', '2026-03-01'].map((due_date) =>
      newRecord<LoanInstallment>({ loan_id: loan.uuid, due_date, amount: 2000, principal_part: 2000, interest_part: 0, status: 'scheduled' }))
    await recordLoan(loan, rows)
    const fields = { date: '2026-02-01', account_id: account.uuid, cc_id: null, payment_method: 'bank' as const, category_id: null, notes: '' }
    const state = async () => ({ installments: await getAll<LoanInstallment>('loan_installments'), transactions: await getAll<Transaction>('transactions') })
    const open = async () => (await getAll<LoanInstallment>('loan_installments')).filter((row) => row.status === 'scheduled').map((row) => row.amount).sort()
    const events: SavedEvent[] = []
    const stop = onSaved((event) => events.push(event))
    try {
      await payInstallment(loan, rows[0], await state(), { ...fields, amount: 500 })
      expect(events.at(-1)!.message).toBe('Pago parcial guardado')
      await events.at(-1)!.undo()
      expect([await open(), (await getAll<Transaction>('transactions')).length]).toEqual([[2000, 2000], 0])

      await payInstallment(loan, rows[0], await state(), { ...fields, amount: 3000 }, 'shorten')
      expect(events.at(-1)!.message).toBe('Cuota y abono extra guardados')
      await events.at(-1)!.undo()
      expect([await open(), (await getAll<Transaction>('transactions')).length]).toEqual([[2000, 2000], 0])
      expect((await getAll<Account>('accounts'))[0].current_balance).toBe(1000)
    } finally {
      stop()
    }
  })

  test('a savings rule and its balance correction are saved together, or not at all', async () => {
    const account = await bank()
    const missing = newRecord<Account>({ name: 'Inversión', type: 'savings', currency: 'MXN', current_balance: 0, opening_balance: 0, balance_date: '2026-01-01' })
    const retiro = newRecord<SavingsBucket>({ name: 'Retiro', rule_type: 'retirement', target: null, account_id: missing.uuid })
    const viajes = newRecord<SavingsBucket>({ name: 'Viajes', rule_type: 'travel', target: null, account_id: null })
    const rule = (moves: { bucket: SavingsBucket; amount: number; reason: string }[]) =>
      applyIncomeRule({ source: 'second_income', incomeTxId: 'income', incomeAccount: account, accounts: [account, missing], reconcile: { account, actual: 1200 }, moves })

    // The savings account was never stored, so the transfer fails and the correction must not stay behind.
    await expect(rule([{ bucket: retiro, amount: 100, reason: 'Retiro' }])).rejects.toThrow()
    expect([(await getAll<Account>('accounts'))[0].current_balance, (await getAll<Transaction>('transactions')).length]).toEqual([1000, 0])

    await rule([{ bucket: viajes, amount: 300, reason: 'Viajes' }])
    expect((await getAll<Account>('accounts'))[0].current_balance).toBe(1200)
    expect((await getAll<Transaction>('transactions')).map((row) => [row.type, row.amount])).toEqual([['adjustment', 200]])
    expect((await getAll<BucketMove>('bucket_moves')).map((row) => row.amount)).toEqual([300])
  })

  test('deleting a loan keeps its payments unlinked, or deletes them and returns the money', async () => {
    const account = await bank()
    const makeLoan = async () => {
      const loan = newRecord<Loan>({
        name: 'Tío', direction: 'borrowed', lender_label: 'Tío', principal: 400, currency: 'MXN', interest: 'none', rate_annual: null,
        installment_amount: 200, frequency: 'monthly', first_due_date: '2026-02-01', installment_count: 2, pay_from_account_id: account.uuid, status: 'active',
      })
      const rows = ['2026-02-01', '2026-03-01'].map((due_date) =>
        newRecord<LoanInstallment>({ loan_id: loan.uuid, due_date, amount: 200, principal_part: 200, interest_part: 0, status: 'scheduled' }))
      await recordLoan(loan, rows)
      await recordTransaction(draftTransaction({ type: 'expense', amount: 200, date: '2026-02-01', account_id: account.uuid, loan_installment_id: rows[0].uuid }))
      return loan
    }
    const state = async () => ({ installments: await getAll<LoanInstallment>('loan_installments'), transactions: await getAll<Transaction>('transactions') })
    const balance = async () => (await getAll<Account>('accounts'))[0].current_balance

    const kept = await makeLoan()
    let now = await state()
    await deleteLoan(kept, now.installments, undefined, { action: 'keep', rows: loanPaymentRows(kept, now.installments, now.transactions) })
    now = await state()
    expect([await balance(), now.transactions.length, now.transactions[0].loan_installment_id, now.installments.length]).toEqual([800, 1, null, 0])

    const dropped = await makeLoan()
    now = await state()
    await deleteLoan(dropped, now.installments, undefined, { action: 'delete', rows: loanPaymentRows(dropped, now.installments, now.transactions) })
    now = await state()
    expect([await balance(), now.transactions.length]).toEqual([800, 1])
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
