import 'fake-indexeddb/auto'
import { expect, test } from 'bun:test'
import { notifyChange, onStoreChange } from './db'

test('a write is announced to other tabs, and their writes reach this tab', async () => {
  const otherTab = new BroadcastChannel('guanabana:db-change')
  const heard = new Promise<unknown>((resolve) => (otherTab.onmessage = (event) => resolve(event.data)))
  notifyChange('accounts')
  expect(await heard).toBe('accounts')

  const reloaded = new Promise<void>((resolve) => {
    const stop = onStoreChange('transactions', () => {
      stop()
      resolve()
    })
  })
  otherTab.postMessage('transactions')
  await reloaded
  otherTab.close()
})
