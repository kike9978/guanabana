import { useEffect, useRef } from 'react'
import { MENU_SCREENS, type SubScreen } from '../app/navigation'
import { FooterHint } from './hud'

/** Setup and settings, reachable from every screen through the status strip. */
export function MenuSheet({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (screen: SubScreen) => void }) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label="Menú"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <header className="panel-head">
        <h2 className="panel-title">Menú</h2>
      </header>
      <ul className="sheet-list">
        {MENU_SCREENS.map((entry) => (
          <li key={entry.id}>
            <button type="button" className="sheet-item" onClick={() => onPick(entry.id)}>
              <span>{entry.label}</span>
              <span className="dim">{entry.hint}</span>
            </button>
          </li>
        ))}
      </ul>
      <FooterHint>Todo se guarda solo en este dispositivo. Respalda seguido.</FooterHint>
    </dialog>
  )
}
