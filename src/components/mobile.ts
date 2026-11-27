import { useEffect, useEffectEvent, useRef } from 'react'

const NARROW = '(max-width: 899px)'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * On a phone, a selection dossier covers the stage. It takes focus when it opens, keeps Tab inside it, closes with
 * Escape, and hands focus back to whatever opened it (usually the row) when it closes.
 */
export function useDossierSheet(openKey: string | null, onClose: () => void) {
  const ref = useRef<HTMLElement>(null)
  const close = useEffectEvent(onClose)

  useEffect(() => {
    if (!openKey) return
    if (!window.matchMedia(NARROW).matches) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ref.current?.focus({ preventScroll: true })

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') return close()
      const sheet = ref.current
      if (event.key !== 'Tab' || !sheet) return
      const items = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null)
      if (items.length === 0) return event.preventDefault()
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === sheet)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !sheet.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [openKey])

  return ref
}

/** Bring a form that opened from a row into the stage on a phone. */
export function useScrollIntoView(key: string | null) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!key) return
    if (!window.matchMedia(NARROW).matches) return
    ref.current?.scrollIntoView({ block: 'start' })
  }, [key])

  return ref
}
