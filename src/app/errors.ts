import { useSyncExternalStore } from 'react'

/** The one failure the shell shows right now. Screens with their own error line keep using it; this catches the rest. */
let current: string | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function reportError(message: string): void {
  current = message
  emit()
}

export function clearError(): void {
  current = null
  emit()
}

/** Clears the shown message only if it is still this one, so a newer failure stays on screen. */
export function clearErrorIf(message: string): void {
  if (current === message) clearError()
}

export function reportedError(): string | null {
  return current
}

export function useReportedError(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    reportedError,
  )
}

export const SAVE_FAILED = 'No se pudo guardar. Tus datos no cambiaron; intenta de nuevo.'
export const READ_FAILED = 'No se pudieron leer tus datos. Recarga la app; si sigue, descarga un respaldo desde Ajustes.'

/** Any promise nobody caught still reaches the user instead of failing silently. */
export function installGlobalErrorNet(): void {
  window.addEventListener('unhandledrejection', (event) => {
    console.error(event.reason)
    reportError(SAVE_FAILED)
  })
}
