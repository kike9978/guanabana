import { describe, expect, test } from 'bun:test'
import type { Account, RecurringItem } from '../db/types'
import { setupComplete, setupSteps } from './setup'

const account = { uuid: 'a', name: 'Banco', type: 'checking', archived: false } as Account
const payday = { uuid: 'p', type: 'income', active: true } as RecurringItem

describe('setupSteps', () => {
  test('starts with nothing done', () => {
    const steps = setupSteps({ accounts: [], cards: [], recurring: [], loans: [], lastBackup: null, skipped: [] })
    expect(steps.filter((step) => step.done)).toEqual([])
  })

  test('optional steps can be skipped; required ones cannot', () => {
    const steps = setupSteps({ accounts: [account], cards: [], recurring: [payday], loans: [], lastBackup: '2026-11-01', skipped: ['bills', 'cards', 'loans', 'paydays'] })
    expect(setupComplete(steps)).toBe(true)
    const without = setupSteps({ accounts: [account], cards: [], recurring: [], loans: [], lastBackup: '2026-11-01', skipped: ['bills', 'cards', 'loans', 'paydays'] })
    expect(without.find((step) => step.id === 'paydays')?.done).toBe(false)
  })
})
