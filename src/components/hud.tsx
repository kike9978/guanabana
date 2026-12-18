import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

export type Tone = 'safe' | 'tight' | 'shortfall' | 'empty'

export function Panel({
  title,
  aside,
  children,
  className = '',
}: {
  title?: string
  aside?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`panel ${className}`}>
      {title && (
        <header className="panel-head">
          <h2 className="panel-title">{title}</h2>
          {aside}
        </header>
      )}
      <div className="panel-body">{children}</div>
    </section>
  )
}

export function FooterHint({ children }: { children: ReactNode }) {
  return <p className="footer-hint">{children}</p>
}

export interface RailItem<T extends string> {
  id: T
  label: string
  value?: string
}

export function Rail<T extends string>({
  items,
  active,
  onSelect,
  label,
}: {
  items: readonly RailItem<T>[]
  active?: T
  onSelect?: (id: T) => void
  label: string
}) {
  return (
    <nav className="rail" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className="rail-chip"
          aria-pressed={active === undefined ? undefined : active === item.id}
          disabled={!onSelect}
          onClick={() => onSelect?.(item.id)}
        >
          <span className="rail-label">{item.label}</span>
          {item.value !== undefined && <span className="rail-value">{item.value}</span>}
        </button>
      ))}
    </nav>
  )
}

export interface SeriesColumn {
  key: string
  label: string
  value: number
  previous?: number
  display: string
}

/** One cyan meter per column. The amber tick is the previous window only. */
export function Series({
  columns,
  selected,
  onSelect,
  label,
}: {
  columns: SeriesColumn[]
  selected?: string | null
  onSelect?: (key: string) => void
  label: string
}) {
  const max = Math.max(1, ...columns.flatMap((c) => [c.value, c.previous ?? 0]))
  const percent = (value: number) => `${Math.round((Math.max(0, value) / max) * 100)}%`
  return (
    <div className={`series${columns.length > 8 ? ' series--dense' : ''}`} role="group" aria-label={label}>
      {columns.map((column) => (
        <button
          key={column.key}
          type="button"
          className="series-col"
          aria-pressed={selected === column.key}
          aria-label={`${column.label}: ${column.display}`}
          onClick={() => onSelect?.(column.key)}
        >
          <span className="series-value">{column.display}</span>
          <span className="series-track">
            <span className="series-fill" style={{ height: percent(column.value) }} />
            {column.previous !== undefined && column.previous > 0 && (
              <span className="series-previous" style={{ bottom: percent(column.previous) }} aria-hidden="true" />
            )}
          </span>
          <span className="series-label">{column.label}</span>
        </button>
      ))}
    </div>
  )
}

export interface LineColumn {
  key: string
  label: string
  value: number
  previous?: number | null
  display: string
  previousDisplay?: string
  tick?: boolean
}

const PAD_X = 1.5
const PAD_Y = 8

function indexAt(event: { clientX: number; currentTarget: { getBoundingClientRect(): DOMRect } }, count: number): number {
  if (count <= 1) return 0
  const rect = event.currentTarget.getBoundingClientRect()
  if (rect.width === 0) return 0
  const ratio = (event.clientX - rect.left) / rect.width
  const padded = (ratio * 100 - PAD_X) / (100 - PAD_X * 2)
  return Math.min(count - 1, Math.max(0, Math.round(padded * (count - 1))))
}

const LABEL_GAP = 76

function axisAlign(point: number, count: number): string {
  if (count > 1 && point === 0) return 'is-start'
  if (count > 1 && point === count - 1) return 'is-end'
  return 'is-mid'
}

/** Drop labels that would sit on top of each other at this width. The first and last stay. */
function visibleTicks(indexes: number[], xOf: (index: number) => number, width: number): number[] {
  if (indexes.length <= 1) return indexes
  const last = indexes[indexes.length - 1]
  if (width === 0) return [indexes[0], last]
  const x = (point: number) => (xOf(point) / 100) * width
  const kept: number[] = []
  for (const point of indexes) {
    if (point === last) break
    const prev = kept.at(-1)
    if (prev === undefined || x(point) - x(prev) >= LABEL_GAP) kept.push(point)
  }
  while (kept.length > 1 && x(last) - x(kept[kept.length - 1]) < LABEL_GAP) kept.pop()
  kept.push(last)
  return kept
}

function axisIndexes(columns: { tick?: boolean }[]): number[] {
  const count = columns.length
  if (count === 0) return []
  if (count <= 12) return columns.map((_, index) => index)
  const marked = [...new Set(columns.flatMap((column, index) => (index === 0 || index === count - 1 || column.tick ? [index] : [])))].sort(
    (a, b) => a - b,
  )
  const minGap = (count - 1) / 14
  const kept: number[] = []
  for (const index of marked) {
    const prev = kept.at(-1)
    if (prev === undefined || index - prev >= minGap) {
      kept.push(index)
      continue
    }
    if (index === count - 1 && kept.length > 1) kept[kept.length - 1] = index
  }
  return kept
}

function lineRuns(points: (string | null)[]): string[] {
  const lines: string[] = []
  let run: string[] = []
  for (const point of points) {
    if (point === null) {
      if (run.length > 1) lines.push(run.join(' '))
      run = []
    } else run.push(point)
  }
  if (run.length > 1) lines.push(run.join(' '))
  return lines
}

/** One cyan line. Amber is the previous window only. Scrub to read a point; the amount opens its movements. */
export function LineSeries({
  columns,
  onSelect,
  label,
}: {
  columns: LineColumn[]
  onSelect?: (key: string) => void
  label: string
}) {
  const [active, setActive] = useState(Number.MAX_SAFE_INTEGER)
  const axisRef = useRef<HTMLDivElement>(null)
  const [axisWidth, setAxisWidth] = useState(0)
  const count = columns.length
  const index = count === 0 ? 0 : Math.min(active, count - 1)
  useEffect(() => {
    const node = axisRef.current
    if (!node) return
    const measure = () => setAxisWidth(node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [count])
  if (count === 0) return null

  const values = columns.flatMap((column) => (column.previous == null ? [column.value] : [column.value, column.previous]))
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const span = max - min
  const xOf = (point: number) => (count === 1 ? 50 : PAD_X + (point / (count - 1)) * (100 - PAD_X * 2))
  const yOf = (value: number) => (span === 0 ? 100 - PAD_Y : PAD_Y + (1 - (value - min) / span) * (100 - PAD_Y * 2))
  const column = columns[index]
  const showPrevious = columns.some((entry) => entry.previous)
  const currentLine = lineRuns(columns.map((entry, point) => `${xOf(point)},${yOf(entry.value)}`))
  const previousLine = showPrevious
    ? lineRuns(columns.map((entry, point) => (entry.previous == null ? null : `${xOf(point)},${yOf(entry.previous)}`)))
    : []
  const valueText = `${column.label}: ${column.display}${column.previousDisplay !== undefined ? `. Anterior ${column.previousDisplay}` : ''}`

  function scrub(event: PointerEvent<SVGSVGElement>) {
    setActive(indexAt(event, count))
  }

  function onKeyDown(event: KeyboardEvent<SVGSVGElement>) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      setActive(Math.min(count - 1, Math.max(0, index + (event.key === 'ArrowRight' ? 1 : -1))))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActive(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActive(count - 1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect?.(column.key)
    }
  }

  return (
    <div className="line-series">
      <button type="button" className="readout line-readout" onClick={() => onSelect?.(column.key)}>
        <span className="dim">{column.label}</span>
        <span className="line-figures">
          <span className="mono">{column.display}</span>
          {column.previousDisplay !== undefined && <span className="dim mono">{`anterior ${column.previousDisplay}`}</span>}
        </span>
      </button>
      <div className="line-plot">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="slider"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={count - 1}
          aria-valuenow={index}
          aria-valuetext={valueText}
          tabIndex={0}
          onPointerDown={scrub}
          onPointerMove={(event) => {
            if (event.pointerType === 'mouse' || event.buttons > 0) scrub(event)
          }}
          onKeyDown={onKeyDown}
        >
          <line x1="0" x2="100" y1={yOf(0)} y2={yOf(0)} className="line-zero" vectorEffect="non-scaling-stroke" />
          {previousLine.map((points, line) => (
            <polyline key={`p${line}`} points={points} className="line-previous" vectorEffect="non-scaling-stroke" />
          ))}
          {currentLine.map((points, line) => (
            <polyline key={`c${line}`} points={points} className="line-current" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {count <= 12 &&
          columns.map((entry, point) => (
            <span key={entry.key} className="line-marker line-marker-quiet" style={{ left: `${xOf(point)}%`, top: `${yOf(entry.value)}%` }} />
          ))}
        <span className="line-guide" style={{ left: `${xOf(index)}%` }} />
        {showPrevious && column.previous != null && (
          <span className="line-marker line-marker-previous" style={{ left: `${xOf(index)}%`, top: `${yOf(column.previous)}%` }} />
        )}
        <span className="line-marker" style={{ left: `${xOf(index)}%`, top: `${yOf(column.value)}%` }} />
      </div>
      <div ref={axisRef} className="line-axis" aria-hidden="true">
        {visibleTicks(axisIndexes(columns), xOf, axisWidth).map((point) => (
          <span key={columns[point].key} className={axisAlign(point, count)} style={{ left: `${xOf(point)}%` }}>
            {columns[point].label}
          </span>
        ))}
      </div>
    </div>
  )
}

export function StatBar({
  label,
  value,
  ratio,
  tone = 'safe',
  marker,
}: {
  label: string
  value: string
  ratio: number
  tone?: Tone
  marker?: number
}) {
  const percent = (value: number) => `${Math.round(Math.min(Math.max(value, 0), 1) * 100)}%`
  return (
    <div className={`stat-bar tone-${tone}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-track">
        <span className="stat-fill" style={{ width: percent(ratio) }} />
        {marker !== undefined && <span className="stat-marker" style={{ left: percent(marker) }} aria-hidden="true" />}
      </span>
      <span className="stat-value">{value}</span>
    </div>
  )
}

export function GradeCard({
  grade,
  title,
  value,
  meta,
  tone = 'safe',
  progress,
  selected,
  onSelect,
}: {
  grade: string
  title: string
  value: string
  meta: string
  tone?: Tone
  progress?: number
  selected?: boolean
  onSelect?: () => void
}) {
  const body = (
    <>
      <span className="grade-head">{grade}</span>
      <span className="grade-body">
        <span className="grade-title">{title}</span>
        <span className="grade-value">{value}</span>
        {progress !== undefined && (
          <span className="stat-track">
            <span className="stat-fill" style={{ width: `${Math.round(Math.min(Math.max(progress, 0), 1) * 100)}%` }} />
          </span>
        )}
        <span className="grade-meta">{meta}</span>
      </span>
    </>
  )
  if (!onSelect) return <article className={`grade-card tone-${tone}`}>{body}</article>
  return (
    <button type="button" className={`grade-card tone-${tone}`} aria-pressed={selected} onClick={onSelect}>
      {body}
    </button>
  )
}
