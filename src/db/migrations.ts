import { inferredOpening, ledgerTotals, type BalanceDrift } from '../lib/balanceCheck'
import { todayIso } from '../lib/dates'
import { roundMoney } from '../lib/money'
import { complete, notifyChange, openDb, settle, type StoreName } from './db'
import type { Account, CreditCard, Settings, Transaction } from './types'

/** Settings is one row under a fixed key, so two tabs seeding at once can't create a second copy. */
export const SETTINGS_ID = 'settings'

function getAllIn<T>(tx: IDBTransaction, store: StoreName): Promise<T[]> {
  return settle(tx.objectStore(store).getAll()) as Promise<T[]>
}

/**
 * Accounts and cards saved before the ledger check have no opening balance. Record the one that matches today's
 * ledger so later drift shows up. Runs in one transaction, so a movement can't land between the read and the write.
 */
export async function backfillOpeningBalances(): Promise<number> {
  const db = await openDb()
  const tx = db.transaction(['accounts', 'credit_cards', 'transactions'], 'readwrite')
  const done = complete(tx)
  const [accounts, cards, transactions] = await Promise.all([
    getAllIn<Account>(tx, 'accounts'),
    getAllIn<CreditCard>(tx, 'credit_cards'),
    getAllIn<Transaction>(tx, 'transactions'),
  ])
  const totals = ledgerTotals(transactions)
  let changed = 0
  for (const account of accounts.filter((a) => a.opening_balance === undefined)) {
    tx.objectStore('accounts').put({ ...account, opening_balance: inferredOpening('accounts', account, totals) })
    changed++
  }
  for (const card of cards.filter((c) => c.opening_balance === undefined)) {
    tx.objectStore('credit_cards').put({ ...card, opening_balance: inferredOpening('credit_cards', card, totals) })
    changed++
  }
  await done
  if (changed > 0) {
    notifyChange('accounts')
    notifyChange('credit_cards')
  }
  return changed
}

/** Moves a settings row saved under a random id to `SETTINGS_ID`, keeping the newest when there are several. */
export async function normalizeSettings(): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('settings', 'readwrite')
  const done = complete(tx)
  const rows = await getAllIn<Settings>(tx, 'settings')
  const store = tx.objectStore('settings')
  if (rows.length === 0 || (rows.length === 1 && rows[0].uuid === SETTINGS_ID)) {
    await done
    return
  }
  const newest = rows.reduce((best, row) => (row.updated_at > best.updated_at ? row : best))
  for (const row of rows) if (row.uuid !== SETTINGS_ID) store.delete(row.uuid)
  store.put({ ...newest, uuid: SETTINGS_ID })
  await done
  notifyChange('settings')
}

/**
 * Overdue bills carry over past payday from the day this runs, never retroactively, so a month of occurrences the
 * user never registered doesn't suddenly reserve.
 */
export async function startOverdueTracking(): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('settings', 'readwrite')
  const done = complete(tx)
  const store = tx.objectStore('settings')
  const row = (await settle(store.get(SETTINGS_ID))) as Settings | undefined
  const marked = row !== undefined && row.overdue_bills_from === undefined
  if (marked) store.put({ ...row, overdue_bills_from: todayIso(), updated_at: new Date().toISOString() })
  await done
  if (marked) notifyChange('settings')
}

/** Every one-off fix-up that keeps stored data in the current shape. Safe to run more than once. */
export async function runDataMigrations(): Promise<void> {
  await normalizeSettings()
  await backfillOpeningBalances()
  await startOverdueTracking()
}

/**
 * Sets each drifted balance back to opening plus movements. Only for rows the user confirmed, and only when the row
 * still holds the balance they saw, so a movement saved meanwhile is never overwritten.
 */
export async function repairBalances(drifts: BalanceDrift[]): Promise<number> {
  const db = await openDb()
  const tx = db.transaction(['accounts', 'credit_cards'], 'readwrite')
  const done = complete(tx)
  const now = new Date().toISOString()
  let fixed = 0
  for (const drift of drifts) {
    const store = tx.objectStore(drift.store)
    const current = (await settle(store.get(drift.uuid))) as Account | CreditCard | undefined
    if (!current || roundMoney(current.current_balance) !== drift.stored) continue
    store.put({ ...current, current_balance: drift.expected, updated_at: now })
    fixed++
  }
  await done
  notifyChange('accounts')
  notifyChange('credit_cards')
  return fixed
}
