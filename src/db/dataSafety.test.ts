import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { findBalanceDrift } from '../lib/balanceCheck'
import { buildBackup, encryptBackup, PassphraseRequiredError, readBackupFile, restoreBackup, restorePoint, undoRestore, validateBackup } from './backup'
import { closeDb, getAll, newRecord, putMany } from './db'
import { deleteTransaction, draftTransaction, LedgerConflictError, recordTransaction, updateTransaction } from './ledger'
import { backfillOpeningBalances, normalizeSettings, repairBalances, SETTINGS_ID } from './migrations'
import { seedDefaults } from './seed'
import type { Account, Category, Settings, Transaction } from './types'

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}

async function reset() {
  await closeDb()
  await deleteDatabase('guanabana')
  await deleteDatabase('guanabana-safety')
}

beforeEach(reset)
afterEach(closeDb)

async function bank(balance = 1000): Promise<Account> {
  const record = newRecord<Account>({ name: 'Banco', type: 'checking', currency: 'MXN', current_balance: balance, opening_balance: balance, balance_date: '2026-01-01' })
  await putMany('accounts', [record])
  return record
}

async function balanceOf(uuid: string): Promise<number> {
  return (await getAll<Account>('accounts')).find((a) => a.uuid === uuid)!.current_balance
}

const expense = (account: Account, amount: number) => draftTransaction({ type: 'expense', amount, date: '2026-01-02', account_id: account.uuid })

describe('ledger writes', () => {
  test('deleting the same movement twice reverses its balance once', async () => {
    const account = await bank()
    const tx = expense(account, 100)
    await recordTransaction(tx)
    await deleteTransaction(tx)
    await deleteTransaction(tx)
    expect(await balanceOf(account.uuid)).toBe(1000)
  })

  test('an edit from a stale copy is refused and changes nothing', async () => {
    const account = await bank()
    const original = expense(account, 100)
    await recordTransaction(original)
    await updateTransaction(original, { ...original, amount: 150 })
    expect(await balanceOf(account.uuid)).toBe(850)

    const stale = original
    await expect(updateTransaction(stale, { ...stale, amount: 999 })).rejects.toBeInstanceOf(LedgerConflictError)
    expect(await balanceOf(account.uuid)).toBe(850)
  })

  test('an edit of a deleted movement is refused', async () => {
    const account = await bank()
    const tx = expense(account, 100)
    await recordTransaction(tx)
    await deleteTransaction(tx)
    await expect(updateTransaction(tx, { ...tx, amount: 50 })).rejects.toBeInstanceOf(LedgerConflictError)
    expect(await balanceOf(account.uuid)).toBe(1000)
  })
})

describe('seeding and settings', () => {
  test('two tabs seeding at once create one copy of each default', async () => {
    await Promise.all([seedDefaults(), seedDefaults()])
    const settings = await getAll<Settings>('settings')
    expect(settings.map((s) => s.uuid)).toEqual([SETTINGS_ID])
    const keys = (await getAll<Category>('categories')).map((c) => c.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('settings under a random id move to the fixed key, keeping the newest', async () => {
    const base = { buffer_mxn: 0, first_income_rule: { target_bucket: 'emergency' as const }, second_income_rule: { retirement_pct: 0.2, travel_mxn: 0 } }
    await putMany('settings', [
      { ...newRecord<Settings>({ ...base, buffer_mxn: 1 }), updated_at: '2026-01-01T00:00:00Z' },
      { ...newRecord<Settings>({ ...base, buffer_mxn: 2 }), updated_at: '2026-02-01T00:00:00Z' },
    ])
    await normalizeSettings()
    const settings = await getAll<Settings>('settings')
    expect(settings).toHaveLength(1)
    expect(settings[0]).toMatchObject({ uuid: SETTINGS_ID, buffer_mxn: 2 })
  })
})

describe('balance baseline', () => {
  test('backfill records an opening balance, then drift is found and repaired', async () => {
    const legacy = newRecord<Account>({ name: 'Viejo', type: 'checking', currency: 'MXN', current_balance: 500, balance_date: '2026-01-01' })
    await putMany('accounts', [legacy])
    await recordTransaction(expense(legacy, 100))
    expect(await backfillOpeningBalances()).toBe(1)
    expect((await getAll<Account>('accounts'))[0].opening_balance).toBe(500)

    const [stored] = await getAll<Account>('accounts')
    await putMany('accounts', [{ ...stored, current_balance: 1234 }])
    const drifts = findBalanceDrift(await getAll<Account>('accounts'), [], await getAll<Transaction>('transactions'))
    expect(drifts).toMatchObject([{ stored: 1234, expected: 400 }])

    expect(await repairBalances(drifts)).toBe(1)
    expect(await balanceOf(legacy.uuid)).toBe(400)
  })
})

describe('backup and restore', () => {
  test('restore keeps a restore point that undo brings back', async () => {
    const before = await bank(1000)
    const snapshot = await buildBackup()
    await putMany('accounts', [{ ...before, name: 'Después' }])

    await restoreBackup(snapshot)
    expect((await getAll<Account>('accounts'))[0].name).toBe('Banco')
    expect(await restorePoint()).not.toBeNull()

    expect(await undoRestore()).toBe(true)
    expect((await getAll<Account>('accounts'))[0].name).toBe('Después')
  })

  test('a damaged backup is refused before anything is cleared', async () => {
    const account = await bank()
    const snapshot = await buildBackup()
    const broken = { ...snapshot, stores: { ...snapshot.stores, accounts: [{ ...account, current_balance: 'mil' }] } }
    await expect(restoreBackup(broken as never)).rejects.toThrow(/dañado/)
    expect(await balanceOf(account.uuid)).toBe(1000)
  })

  test('validation rejects movements that point to a missing account', () => {
    const tx = draftTransaction({ type: 'expense', amount: 1, date: '2026-01-01', account_id: 'ghost' })
    expect(() => validateBackup({ app: 'guanabana', format: 1, exported_at: '', stores: { accounts: [], transactions: [tx] } })).toThrow(/no existe/)
  })

  test('encrypted backups need the right passphrase', async () => {
    await bank(42)
    const backup = await buildBackup()
    const text = JSON.stringify(await encryptBackup(backup, 'correct horse', 1000))
    expect(text).not.toContain('Banco')
    await expect(readBackupFile(text)).rejects.toBeInstanceOf(PassphraseRequiredError)
    await expect(readBackupFile(text, 'wrong pass')).rejects.toThrow(/contraseña/)
    expect((await readBackupFile(text, 'correct horse')).stores.accounts).toHaveLength(1)
  })
})
