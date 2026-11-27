import type { DbStatus } from '../db/useLocalDb'
import { useMoneyData } from '../db/useMoneyData'
import { cycleProgress, incomeCycle } from '../lib/cycle'
import { daysBetween } from '../lib/dates'
import { formatTime } from '../lib/format'
import { useClock } from '../lib/useClock'
import { Icon } from './Icon'

const DB_LABEL: Record<DbStatus['state'], string> = {
  opening: 'Abriendo datos',
  ready: 'Datos locales',
  error: 'Sin acceso a datos',
}

function daysLabel(days: number): string {
  if (days <= 0) return 'Hoy'
  if (days === 1) return 'Mañana'
  return `En ${days} días`
}

export interface Crumb {
  label: string
  /** Absent on the last crumb, the screen you are on. */
  onSelect?: () => void
}

export function StatusStrip({ path, db, onBack, onMenu }: { path: Crumb[]; db: DbStatus; onBack?: () => void; onMenu: () => void }) {
  const now = useClock()
  const { recurring, overrides } = useMoneyData()
  const cycle = incomeCycle(recurring, now, overrides)
  const progress = cycle.hasSchedule ? cycleProgress(cycle, now) : 0
  const value = cycle.nextIncome ? daysLabel(daysBetween(now, cycle.nextIncome)) : '—'

  return (
    <header className="status-strip">
      {onBack && (
        <button type="button" className="status-back" aria-label="Volver" onClick={onBack}>
          <Icon name="back" size={18} />
        </button>
      )}
      <div className="status-id">
        <span className="status-version">GUANABANA VER 0.1</span>
        <nav className="status-path" aria-label="Ruta">
          {path.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`}>
              {index > 0 && <span className="status-sep"> › </span>}
              {crumb.onSelect ? (
                <button type="button" className="status-crumb" onClick={crumb.onSelect}>
                  {crumb.label}
                </button>
              ) : (
                <span aria-current="page">{crumb.label}</span>
              )}
            </span>
          ))}
        </nav>
      </div>

      <div className="status-meter" aria-label={cycle.nextIncome ? `Próximo ingreso: ${value}` : 'Próximo ingreso: sin fecha'}>
        <span className="meter-label">Próx. ingreso</span>
        <span className="meter-track">
          <span className="meter-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
        <span className="meter-value">{value}</span>
      </div>

      <div className="status-end">
        <span className={`status-db db-${db.state}`} title={db.state === 'error' ? db.message : undefined}>
          {DB_LABEL[db.state]}
        </span>
        <time className="status-clock" dateTime={now.toISOString()}>
          {formatTime(now)}
        </time>
        <button type="button" className="status-menu" aria-label="Menú" aria-haspopup="dialog" onClick={onMenu}>
          <Icon name="menu" size={18} />
        </button>
      </div>
    </header>
  )
}
