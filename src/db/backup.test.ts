import { describe, expect, test } from 'bun:test'
import { parseBackup } from './backup'

describe('parseBackup', () => {
  test('accepts a valid backup', () => {
    const text = JSON.stringify({ app: 'guanabana', format: 1, exported_at: '2026-11-27T00:00:00Z', stores: { accounts: [{ uuid: 'a', updated_at: 'x', current_balance: 0 }] } })
    expect(parseBackup(text).stores.accounts).toHaveLength(1)
  })

  test('rejects non-JSON, foreign files, and damaged stores', () => {
    expect(() => parseBackup('nope')).toThrow()
    expect(() => parseBackup(JSON.stringify({ app: 'other', format: 1, stores: {} }))).toThrow()
    expect(() => parseBackup(JSON.stringify({ app: 'guanabana', format: 1, stores: { accounts: [{}] } }))).toThrow()
  })
})
