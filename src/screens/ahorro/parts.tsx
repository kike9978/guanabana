import { money } from './shared'

export function Change({ label, before, after, total = false }: { label: string; before: number; after: number; total?: boolean }) {
  return (
    <div className={total ? 'dossier-total' : 'readout'}>
      <span className={total ? undefined : 'dim'}>{label}</span>
      <span className={`mono${after < 0 ? ' text-heat' : ''}`}>{before === after ? money(after) : `${money(before)} → ${money(after)}`}</span>
    </div>
  )
}
