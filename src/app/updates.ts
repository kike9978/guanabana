import { useSyncExternalStore } from 'react'

/** A new build that installed and is waiting for the user to switch to it. */
let waiting: ServiceWorker | null = null
const listeners = new Set<() => void>()

function setWaiting(worker: ServiceWorker | null): void {
  waiting = worker
  for (const listener of listeners) listener()
}

export function useWaitingUpdate(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => waiting !== null,
  )
}

/** Switches to the waiting build; the page reloads once the new worker is in control. */
export function applyUpdate(): void {
  waiting?.postMessage('SKIP_WAITING')
}

/**
 * Registers the worker. A new build never takes over on its own: that could delete files the open page still
 * loads. It waits until the user taps Actualizar.
 */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        const track = (worker: ServiceWorker | null) => {
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) setWaiting(worker)
          })
        }
        if (registration.waiting && navigator.serviceWorker.controller) setWaiting(registration.waiting)
        track(registration.installing)
        registration.addEventListener('updatefound', () => track(registration.installing))
        // Installed apps can stay open for days; look for a new build when the app comes back to the front.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') registration.update().catch(() => undefined)
        })
      })
      .catch((error: unknown) => console.warn('Service worker registration failed', error))

    let reloading = false
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return
      reloading = true
      location.reload()
    })
  })
}
