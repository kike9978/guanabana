import { complete, getAll, notifyChange, openDb, STORES, type StoreName } from './db'
import type { BaseRecord } from './types'

const BACKUP_APP = 'guanabana'
const BACKUP_FORMAT = 1
const LAST_BACKUP_KEY = 'guanabana:last-backup'

export interface Backup {
  app: typeof BACKUP_APP
  format: typeof BACKUP_FORMAT
  exported_at: string
  stores: Partial<Record<StoreName, BaseRecord[]>>
}

export async function buildBackup(): Promise<Backup> {
  const stores: Backup['stores'] = {}
  for (const store of STORES) stores[store] = await getAll(store)
  return { app: BACKUP_APP, format: BACKUP_FORMAT, exported_at: new Date().toISOString(), stores }
}

/** Saves the whole database as a JSON file the user keeps outside the browser. */
export async function downloadBackup(): Promise<void> {
  const backup = await buildBackup()
  const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `guanabana-respaldo-${backup.exported_at.slice(0, 10)}.json`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  localStorage.setItem(LAST_BACKUP_KEY, backup.exported_at)
}

export function lastBackupAt(): string | null {
  return localStorage.getItem(LAST_BACKUP_KEY)
}

export function parseBackup(text: string): Backup {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('El archivo no es un respaldo válido.')
  }
  const backup = value as Partial<Backup> | null
  if (!backup || backup.app !== BACKUP_APP || typeof backup.stores !== 'object' || backup.stores === null) {
    throw new Error('El archivo no es un respaldo de Guanabana.')
  }
  if (backup.format !== BACKUP_FORMAT) throw new Error('Este respaldo es de una versión que no se puede leer.')
  for (const [store, records] of Object.entries(backup.stores)) {
    if (!(STORES as readonly string[]).includes(store)) continue
    if (!Array.isArray(records) || records.some((r) => typeof r?.uuid !== 'string')) {
      throw new Error(`El respaldo está dañado (${store}).`)
    }
  }
  return backup as Backup
}

/** Replaces every store with the backup's contents in one transaction: all or nothing. */
export async function restoreBackup(backup: Backup): Promise<void> {
  const db = await openDb()
  const tx = db.transaction([...STORES], 'readwrite')
  for (const store of STORES) {
    const objectStore = tx.objectStore(store)
    objectStore.clear()
    for (const record of backup.stores[store] ?? []) objectStore.put(record)
  }
  await complete(tx)
  for (const store of STORES) notifyChange(store)
}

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
