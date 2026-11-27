import type { SetupStepId } from '../lib/setup'

/** Checklist choices are per device, like the backup date: they say nothing about the money itself. */
const SKIPPED_KEY = 'guanabana:setup-skipped'
const HIDDEN_KEY = 'guanabana:setup-hidden'

export function skippedSetupSteps(): SetupStepId[] {
  try {
    const value = JSON.parse(localStorage.getItem(SKIPPED_KEY) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

export function skipSetupStep(id: SetupStepId): SetupStepId[] {
  const next = [...new Set([...skippedSetupSteps(), id])]
  localStorage.setItem(SKIPPED_KEY, JSON.stringify(next))
  return next
}

export function setupHidden(): boolean {
  return localStorage.getItem(HIDDEN_KEY) === '1'
}

export function hideSetup(): void {
  localStorage.setItem(HIDDEN_KEY, '1')
}
