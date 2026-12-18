import { complete, notifyChange, openDb, settle, STORES, type StoreName } from './db'
import { LAST_BACKUP_KEY, lastBackupAt } from './backupReminder'
import { runDataMigrations } from './migrations'
import { MONEY_FIELDS, pesosToCents } from './moneyFields'
import type { BaseRecord, Transaction } from './types'

const BACKUP_APP = 'guanabana'
/** 1 stored pesos; 2 stores integer centavos. Format 1 files still restore: they are converted when read. */
const BACKUP_FORMAT = 2
const PESOS_FORMAT = 1

export interface Backup {
  app: typeof BACKUP_APP
  format: typeof BACKUP_FORMAT
  exported_at: string
  stores: Partial<Record<StoreName, BaseRecord[]>>
}

/** A backup file locked with a passphrase: AES-GCM over the plain backup JSON, key from PBKDF2. */
interface EncryptedBackup {
  app: typeof BACKUP_APP
  format: typeof BACKUP_FORMAT
  exported_at: string
  encrypted: { kdf: 'PBKDF2-SHA256'; iterations: number; salt: string; iv: string; data: string }
}

export class PassphraseRequiredError extends Error {
  constructor() {
    super('Este respaldo tiene contraseña.')
  }
}

/** Reads every store in one transaction, so the file is a single consistent moment. */
export async function buildBackup(): Promise<Backup> {
  const db = await openDb()
  const tx = db.transaction([...STORES], 'readonly')
  const rows = await Promise.all(STORES.map((store) => settle(tx.objectStore(store).getAll()) as Promise<BaseRecord[]>))
  const stores: Backup['stores'] = {}
  STORES.forEach((store, index) => (stores[store] = rows[index]))
  return { app: BACKUP_APP, format: BACKUP_FORMAT, exported_at: new Date().toISOString(), stores }
}

// ---------- Encryption ----------

const PBKDF2_ITERATIONS = 600_000

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptBackup(backup: Backup, passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<EncryptedBackup> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, iterations)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(backup)))
  return {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    exported_at: backup.exported_at,
    encrypted: { kdf: 'PBKDF2-SHA256', iterations, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data)) },
  }
}

async function decryptBackup(file: EncryptedBackup, passphrase: string): Promise<string> {
  const { iterations, salt, iv, data } = file.encrypted
  const key = await deriveKey(passphrase, fromBase64(salt), iterations)
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, key, fromBase64(data))
    return new TextDecoder().decode(plain)
  } catch {
    throw new Error('La contraseña no es correcta o el archivo está dañado.')
  }
}

// ---------- Export ----------

/** Saves the whole database as a file the user keeps outside the browser. With a passphrase, the file is encrypted. */
export async function downloadBackup(passphrase?: string): Promise<void> {
  const backup = await buildBackup()
  const locked = passphrase ? await encryptBackup(backup, passphrase) : null
  const blob = new Blob([JSON.stringify(locked ?? backup)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `guanabana-respaldo-${backup.exported_at.slice(0, 10)}.${locked ? 'guanabana' : 'json'}`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  localStorage.setItem(LAST_BACKUP_KEY, backup.exported_at)
}

export { lastBackupAt }

// ---------- Import and validation ----------

/** Money and count fields that must be finite numbers for balances and projections to stay sane. */
const NUMERIC_FIELDS: Partial<Record<StoreName, { required: string[]; optional?: string[] }>> = {
  accounts: { required: ['current_balance'], optional: ['opening_balance'] },
  credit_cards: { required: ['current_balance', 'limit', 'statement_day', 'due_day'], optional: ['opening_balance'] },
  transactions: { required: ['amount'], optional: ['original_amount', 'fx_rate'] },
  transaction_lines: { required: ['line_total'] },
  loans: { required: ['principal', 'installment_count'] },
  loan_installments: { required: ['amount'] },
  bucket_moves: { required: ['amount'] },
  budgets: { required: ['limit_mxn'] },
  recurring_overrides: { required: ['amount'] },
  plan_items: { required: ['amount'] },
  planned_contributions: { required: ['amount'] },
  settings: { required: ['buffer_mxn'] },
  fx_trips: { required: ['rate_to_mxn'] },
}

const TRANSACTION_TYPES = new Set(['income', 'expense', 'transfer', 'cc_payment', 'adjustment'])
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const isFiniteNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value)

function damaged(store: string, detail: string): never {
  throw new Error(`El respaldo está dañado (${store}: ${detail}).`)
}

/** Checks shape and references, so a restore can't leave balances that the ledger can't explain. */
export function validateBackup(value: unknown): Backup {
  const backup = value as Partial<Backup> | null
  if (!backup || backup.app !== BACKUP_APP || typeof backup.stores !== 'object' || backup.stores === null) {
    throw new Error('El archivo no es un respaldo de Guanabana.')
  }
  const format: unknown = backup.format
  if (format !== BACKUP_FORMAT && format !== PESOS_FORMAT) throw new Error('Este respaldo es de una versión que no se puede leer.')

  for (const [store, records] of Object.entries(backup.stores)) {
    if (!(STORES as readonly string[]).includes(store)) continue
    if (!Array.isArray(records)) damaged(store, 'no es una lista')
    const fields = NUMERIC_FIELDS[store as StoreName]
    const seen = new Set<string>()
    for (const record of records as unknown[]) {
      const row = record as Record<string, unknown> | null
      if (typeof row !== 'object' || row === null || typeof row.uuid !== 'string' || row.uuid === '') damaged(store, 'registro sin id')
      if (typeof row.updated_at !== 'string') damaged(store, 'registro sin fecha de cambio')
      if (seen.has(row.uuid)) damaged(store, 'id repetido')
      seen.add(row.uuid)
      for (const field of fields?.required ?? []) if (!isFiniteNumber(row[field])) damaged(store, `${field} no es un número`)
      // Optional money fields may be omitted or explicitly null (e.g. FX fields cleared for MXN spends).
      for (const field of fields?.optional ?? []) {
        const value = row[field]
        if (value !== undefined && value !== null && !isFiniteNumber(value)) damaged(store, `${field} no es un número`)
      }
    }
  }

  const inCents = format === PESOS_FORMAT ? withCents(backup as Backup) : (backup as Backup)
  for (const [store, fields] of Object.entries(MONEY_FIELDS) as [StoreName, string[]][]) {
    const whole = fields.filter((field) => !field.includes('.') && !field.includes('[') && field !== 'unit_price')
    for (const row of (inCents.stores[store] ?? []) as unknown as Record<string, unknown>[]) {
      for (const field of whole) {
        const value = row[field]
        if (typeof value === 'number' && !Number.isInteger(value)) damaged(store, `${field} tiene fracciones de centavo`)
      }
    }
  }

  const ids = (store: StoreName) => new Set((backup.stores?.[store] ?? []).map((row) => row.uuid))
  const accounts = ids('accounts')
  const cards = ids('credit_cards')
  for (const tx of (backup.stores.transactions ?? []) as Transaction[]) {
    if (!TRANSACTION_TYPES.has(tx.type)) damaged('transactions', 'tipo desconocido')
    if (typeof tx.date !== 'string' || !ISO_DATE.test(tx.date)) damaged('transactions', 'fecha inválida')
    for (const id of [tx.account_id, tx.to_account_id]) if (id && !accounts.has(id)) damaged('transactions', 'cuenta que no existe')
    if (tx.cc_id && !cards.has(tx.cc_id)) damaged('transactions', 'tarjeta que no existe')
  }
  return inCents
}

/** A format 1 backup (pesos) as format 2 (centavos). */
function withCents(backup: Backup): Backup {
  const stores: Backup['stores'] = {}
  for (const [store, rows] of Object.entries(backup.stores) as [StoreName, BaseRecord[]][]) {
    stores[store] = rows.map((row) => pesosToCents(store, row))
  }
  return { ...backup, format: BACKUP_FORMAT, stores }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('El archivo no es un respaldo válido.')
  }
}

const isEncrypted = (value: unknown): value is EncryptedBackup =>
  typeof value === 'object' && value !== null && typeof (value as EncryptedBackup).encrypted?.data === 'string'

/** Reads a plain backup. Use `readBackupFile` when the file may be encrypted. */
export function parseBackup(text: string): Backup {
  const value = parseJson(text)
  if (isEncrypted(value)) throw new PassphraseRequiredError()
  return validateBackup(value)
}

/** Reads a plain or encrypted backup. Throws `PassphraseRequiredError` when it is locked and no passphrase was given. */
export async function readBackupFile(text: string, passphrase?: string): Promise<Backup> {
  const value = parseJson(text)
  if (!isEncrypted(value)) return validateBackup(value)
  if (value.app !== BACKUP_APP) throw new Error('El archivo no es un respaldo de Guanabana.')
  if (!passphrase) throw new PassphraseRequiredError()
  return validateBackup(parseJson(await decryptBackup(value, passphrase)))
}

// ---------- Restore ----------

/**
 * The data as it was right before the last restore, kept in its own database so the restore itself can't clear it.
 * One slot: a later restore replaces it.
 */
const SAFETY_DB = 'guanabana-safety'
const SAFETY_STORE = 'restore_points'
const SAFETY_KEY = 'before-restore'

function openSafetyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SAFETY_DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(SAFETY_STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withSafetyStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openSafetyDb()
  try {
    const tx = db.transaction(SAFETY_STORE, mode)
    const result = await settle(run(tx.objectStore(SAFETY_STORE)))
    await complete(tx)
    return result
  } finally {
    db.close()
  }
}

export async function restorePoint(): Promise<Backup | null> {
  return ((await withSafetyStore('readonly', (store) => store.get(SAFETY_KEY))) as Backup | undefined) ?? null
}

/**
 * Replaces every store with the backup's contents in one transaction: all or nothing. A store the backup doesn't
 * list is emptied too, because a backup is a whole moment; the data from before is kept as a restore point first.
 */
export async function restoreBackup(backup: Backup): Promise<void> {
  const validated = validateBackup(backup)
  const current = await buildBackup()
  await withSafetyStore('readwrite', (store) => store.put(current, SAFETY_KEY))

  const db = await openDb()
  const tx = db.transaction([...STORES], 'readwrite')
  for (const store of STORES) {
    const objectStore = tx.objectStore(store)
    objectStore.clear()
    for (const record of validated.stores[store] ?? []) objectStore.put(record)
  }
  await complete(tx)
  await runDataMigrations()
  for (const store of STORES) notifyChange(store)
}

/** Puts back the data from right before the last restore. The data being replaced becomes the new restore point. */
export async function undoRestore(): Promise<boolean> {
  const point = await restorePoint()
  if (!point) return false
  await restoreBackup(point)
  return true
}

// ---------- Storage ----------

export interface StorageStatus {
  persisted: boolean | null
  usage: number | null
  quota: number | null
}

/** Asks the browser not to evict our data, and reports whether it agreed. */
export async function ensurePersistence(): Promise<StorageStatus> {
  const storage = navigator.storage
  if (!storage) return { persisted: null, usage: null, quota: null }
  let persisted = (await storage.persisted?.()) ?? null
  if (persisted === false) persisted = (await storage.persist?.()) ?? false
  const estimate = await storage.estimate?.().catch(() => undefined)
  return { persisted, usage: estimate?.usage ?? null, quota: estimate?.quota ?? null }
}
