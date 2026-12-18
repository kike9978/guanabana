import { clearErrorIf, reportError } from '../app/errors'
import { MONEY_FIELDS, pesosToCents } from './moneyFields'
import type { BaseRecord } from './types'

export const STORES = [
  'accounts',
  'transactions',
  'transaction_lines',
  'items',
  'places',
  'categories',
  'credit_cards',
  'loans',
  'loan_installments',
  'savings_buckets',
  'savings_rules',
  'bucket_moves',
  'recurring_items',
  'recurring_overrides',
  'budgets',
  'settings',
  'projection_scenarios',
  'plan_items',
  'planned_contributions',
  'ai_jobs',
  'share_events',
  'fx_trips',
] as const

export type StoreName = (typeof STORES)[number]

const DB_NAME = 'guanabana'

/**
 * Schema steps, run in order from the version on disk. Append a step to change the schema; never edit a shipped one.
 * Data fix-ups that don't need a schema change live in `migrations.ts` instead.
 */
const SCHEMA_STEPS: Array<(db: IDBDatabase, tx: IDBTransaction) => void> = [
  // v1–v5: every store keyed by uuid, with an updated_at index. Re-running it only adds stores that are missing.
  (db) => {
    for (const name of STORES) {
      if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'uuid' }).createIndex('updated_at', 'updated_at')
    }
  },
  // v6: lookups the ledger does on every write, so a save doesn't read whole stores.
  (_db, tx) => {
    const index = (store: StoreName, name: string) => {
      const objectStore = tx.objectStore(store)
      if (!objectStore.indexNames.contains(name)) objectStore.createIndex(name, name)
    }
    index('transaction_lines', 'transaction_id')
    index('transaction_lines', 'item_id')
    index('bucket_moves', 'tx_id')
    index('loan_installments', 'loan_id')
    index('loan_installments', 'created_by')
    index('loan_installments', 'replaced_by')
    index('transactions', 'loan_installment_id')
    index('transactions', 'loan_extra_id')
  },
  // v7: amounts move from pesos (1234.5) to integer centavos (123450). Rewritten in the upgrade transaction, so a
  // failure leaves the database on v6 with pesos, and no tab can read a half-converted store.
  (_db, tx) => {
    for (const store of Object.keys(MONEY_FIELDS) as StoreName[]) {
      const request = tx.objectStore(store).openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        cursor.update(pesosToCents(store, cursor.value))
        cursor.continue()
      }
    }
  },
  // v8: deleting an income finds the savings-rule moves it caused.
  (_db, tx) => {
    const store = tx.objectStore('bucket_moves')
    if (!store.indexNames.contains('income_tx_id')) store.createIndex('income_tx_id', 'income_tx_id')
  },
  // v9: income rules as trigger → action rows (replaces settings.*_income_rule + bucket income_share).
  (db) => {
    if (!db.objectStoreNames.contains('savings_rules')) {
      db.createObjectStore('savings_rules', { keyPath: 'uuid' }).createIndex('updated_at', 'updated_at')
    }
  },
  // v10: travel mode — date windows with a trip rate for foreign cash and card spends.
  (db) => {
    if (!db.objectStoreNames.contains('fx_trips')) {
      db.createObjectStore('fx_trips', { keyPath: 'uuid' }).createIndex('updated_at', 'updated_at')
    }
  },
]

/** v1–v5 shipped before steps were numbered; they are all the first step. */
const LEGACY_VERSIONS = 5
export const DB_VERSION = LEGACY_VERSIONS + SCHEMA_STEPS.length - 1

function stepsFrom(oldVersion: number): number {
  return oldVersion <= LEGACY_VERSIONS ? 0 : oldVersion - LEGACY_VERSIONS + 1
}

let dbPromise: Promise<IDBDatabase> | null = null

export const BLOCKED_BY_OLDER_COPY =
  'Guanabana está abierta en otra ventana con una versión anterior. Ciérrala (pestañas de Chrome y apps recientes) para terminar de actualizar; lo que guardes se aplicará al cerrarla.'

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  const opening: Promise<IDBDatabase> = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    let blocked = false

    request.onupgradeneeded = (event) => {
      const db = request.result
      const tx = request.transaction!
      // A fresh database runs every step; an upgrade runs only the steps after its version.
      for (const step of SCHEMA_STEPS.slice(stepsFrom(event.oldVersion))) step(db, tx)
    }

    // An older copy still holds the database. A copy Android has frozen in the background can't answer the request
    // to close, so every read and write waits here until it is closed: say so instead of spinning silently.
    request.onblocked = () => {
      blocked = true
      console.warn('Guanabana is open in another tab with an older version; close it to finish updating.')
      reportError(BLOCKED_BY_OLDER_COPY)
    }

    request.onsuccess = () => {
      const db = request.result
      if (blocked) clearErrorIf(BLOCKED_BY_OLDER_COPY)
      const forget = () => {
        if (dbPromise === opening) dbPromise = null
      }
      // A newer version opened in another tab: let it upgrade, and reopen on the next read or write.
      db.onversionchange = () => {
        db.close()
        forget()
      }
      // The browser closed the connection itself (Android can, under memory pressure): reopen on the next use.
      db.onclose = forget
      resolve(db)
    }

    request.onerror = () => reject(request.error)
  }).catch((error: unknown) => {
    if (dbPromise === opening) dbPromise = null
    throw error
  })

  dbPromise = opening
  return opening
}

/** Closes the open connection so tests (and a restore) can start from a fresh `openDb()`. */
export async function closeDb(): Promise<void> {
  const pending = dbPromise
  dbPromise = null
  if (pending) (await pending.catch(() => null))?.close()
}

/**
 * Android freezes the app when it goes to the background, and a frozen copy can't let a newer version upgrade the
 * database. So a hidden copy lets go of its connection; work already running finishes first, and the next read or
 * write reopens it.
 */
function releaseWhenHidden(): void {
  if (typeof document === 'undefined') return
  const release = () => {
    if (document.visibilityState === 'hidden') void closeDb()
  }
  document.addEventListener('visibilitychange', release)
  document.addEventListener('freeze', release)
  window.addEventListener('pagehide', release)
}

releaseWhenHidden()

export function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export function newRecord<T extends BaseRecord>(fields: Omit<T, keyof BaseRecord>): T {
  return {
    ...fields,
    uuid: crypto.randomUUID(),
    updated_at: new Date().toISOString(),
  } as T
}

export async function getAll<T extends BaseRecord>(store: StoreName): Promise<T[]> {
  const db = await openDb()
  return settle(db.transaction(store).objectStore(store).getAll()) as Promise<T[]>
}

export async function count(store: StoreName): Promise<number> {
  const db = await openDb()
  return settle(db.transaction(store).objectStore(store).count())
}

export async function putMany<T extends BaseRecord>(store: StoreName, records: T[]): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  const objectStore = tx.objectStore(store)
  for (const record of records) {
    objectStore.put(record)
  }
  await complete(tx)
  notifyChange(store)
}

export interface StoreWrite {
  store: StoreName
  put?: BaseRecord[]
  delete?: string[]
}

export async function writeAcross(writes: StoreWrite[]): Promise<void> {
  const stores = [...new Set(writes.map((write) => write.store))]
  const db = await openDb()
  const tx = db.transaction(stores, 'readwrite')
  for (const write of writes) {
    const objectStore = tx.objectStore(write.store)
    for (const record of write.put ?? []) objectStore.put(record)
    for (const uuid of write.delete ?? []) objectStore.delete(uuid)
  }
  await complete(tx)
  for (const store of stores) notifyChange(store)
}

const CHANGE_EVENT = 'guanabana:db-change'
const changes = new EventTarget()

/** Other tabs and the installed app share the database; this tells them to reload a store this tab wrote. */
const otherTabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('guanabana:db-change')

function dispatchLocal(store: StoreName): void {
  changes.dispatchEvent(new CustomEvent<StoreName>(CHANGE_EVENT, { detail: store }))
}

if (otherTabs) {
  otherTabs.onmessage = (event: MessageEvent<unknown>) => {
    if (typeof event.data === 'string' && (STORES as readonly string[]).includes(event.data)) dispatchLocal(event.data as StoreName)
  }
}

export function notifyChange(store: StoreName): void {
  dispatchLocal(store)
  otherTabs?.postMessage(store)
}

export function onStoreChange(store: StoreName, listener: () => void): () => void {
  const handler = (event: Event) => {
    if ((event as CustomEvent<StoreName>).detail === store) listener()
  }
  changes.addEventListener(CHANGE_EVENT, handler)
  return () => changes.removeEventListener(CHANGE_EVENT, handler)
}
