import { useEffect, useState } from 'react'
import { onSaved, type SavedEvent } from '../db/ledger'

const VISIBLE_MS = 6000

/** “Gasto guardado · Deshacer” above the command bar after each save, so a slip is one tap to take back. */
export function SavedToast() {
  const [event, setEvent] = useState<SavedEvent | null>(null)
  const [state, setState] = useState<'idle' | 'undoing' | 'undone' | 'failed'>('idle')

  useEffect(
    () =>
      onSaved((next) => {
        setEvent(next)
        setState('idle')
      }),
    [],
  )

  useEffect(() => {
    if (!event || state === 'undoing') return
    const timer = setTimeout(() => setEvent(null), state === 'idle' ? VISIBLE_MS : 2500)
    return () => clearTimeout(timer)
  }, [event, state])

  if (!event) return null

  async function undo() {
    if (!event) return
    setState('undoing')
    try {
      await event.undo()
      setState('undone')
    } catch {
      setState('failed')
    }
  }

  return (
    <div className="saved-toast" role="status" aria-live="polite">
      <span>
        {state === 'undone' ? 'Se deshizo' : state === 'failed' ? 'No se pudo deshacer: el movimiento cambió. Revísalo en Movimientos.' : event.message}
      </span>
      {(state === 'idle' || state === 'undoing') && (
        <button type="button" className="panel-verb" disabled={state === 'undoing'} onClick={() => void undo()}>
          Deshacer
        </button>
      )}
    </div>
  )
}
