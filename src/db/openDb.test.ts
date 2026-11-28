import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { clearError, reportedError } from '../app/errors'
import { BLOCKED_BY_OLDER_COPY, closeDb, count, DB_VERSION, openDb, STORES } from './db'

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}

function openRaw(version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('guanabana', version)
    // The stores an older build had, so the upgrade has something to add its indexes to.
    request.onupgradeneeded = () => {
      for (const name of STORES) request.result.createObjectStore(name, { keyPath: 'uuid' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

beforeEach(async () => {
  await closeDb()
  await deleteDatabase('guanabana')
  clearError()
})
afterEach(closeDb)

test('an older copy that never lets go is reported, and the open finishes once it closes', async () => {
  // Like a copy Android froze in the background: it holds the old version and ignores the request to close.
  const frozen = await openRaw(DB_VERSION - 1)
  frozen.onversionchange = null

  let opened = false
  const opening = openDb().then((db) => {
    opened = true
    return db
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(opened).toBe(false)
  expect(reportedError()).toBe(BLOCKED_BY_OLDER_COPY)

  frozen.close()
  const db = await opening
  expect(db.version).toBe(DB_VERSION)
  expect(reportedError()).toBeNull()
})

test('a connection the browser closed is replaced on the next use', async () => {
  const first = await openDb()
  first.onclose?.(new Event('close'))
  first.close()
  expect(await count('accounts')).toBe(0)
  expect(await openDb()).not.toBe(first)
})
