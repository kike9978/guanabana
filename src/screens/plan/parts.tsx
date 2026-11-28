import { AmountField, FieldNote, SelectField } from '../../components/fields'
import { Icon } from '../../components/Icon'
import type { PlanItem } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { formatDate } from '../../lib/format'
import { PLAN_ASAP_MONTHS, type ItemResult } from '../../lib/plan'
import { money } from './shared'

export function StatusCell({ item, result }: { item: PlanItem; result: ItemResult | undefined }) {
  if (!item.enabled) return <span className="dim">Apagado</span>
  if (!result) return <span className="dim">—</span>
  if (result.status === 'short') {
    return (
      <span className="text-amber">
        <Icon name="lock" size={14} /> {result.date ? `Faltan ${money(result.short)}` : `No alcanza en ${PLAN_ASAP_MONTHS} meses`}
      </span>
    )
  }
  if (result.status === 'tight') {
    if (result.window && !result.window.allFit && result.window.firstFit) return <span className="text-amber">{`Desde el ${formatDate(result.window.firstFit)}`}</span>
    return <span className="text-amber">{result.drawCapped ? 'Apartado no alcanza' : 'Justo'}</span>
  }
  return <span className="text-cyan">Alcanza</span>
}

export function DrawLines({
  data,
  draws,
  onChange,
  noteFor,
}: {
  data: MoneyData
  draws: { bucket_id: string; amount: string }[]
  onChange: (next: { bucket_id: string; amount: string }[]) => void
  noteFor?: (bucketId: string) => string
}) {
  const buckets = data.buckets.filter((b) => !b.archived)
  if (buckets.length === 0) return <FieldNote>Aún no tienes apartados. Créalos en Ahorro.</FieldNote>
  const set = (index: number, fields: Partial<{ bucket_id: string; amount: string }>) =>
    onChange(draws.map((draw, i) => (i === index ? { ...draw, ...fields } : draw)))
  return (
    <>
      {draws.map((draw, index) => (
        <div key={index}>
          <div className="field-row">
            <SelectField label="Apartado" value={draw.bucket_id} onChange={(v) => set(index, { bucket_id: v })} options={buckets.map((b) => ({ value: b.uuid, label: b.name }))} />
            <AmountField label="Monto (MXN)" value={draw.amount} onChange={(v) => set(index, { amount: v })} />
          </div>
          <span className="panel-verbs">
            {noteFor && <span className="dim">{noteFor(draw.bucket_id)}</span>}
            <button type="button" className="panel-verb" onClick={() => onChange(draws.filter((_, i) => i !== index))}>
              Quitar
            </button>
          </span>
        </div>
      ))}
      {draws.length < buckets.length && (
        <button
          type="button"
          className="panel-verb"
          onClick={() => onChange([...draws, { bucket_id: buckets.find((b) => !draws.some((d) => d.bucket_id === b.uuid))!.uuid, amount: '' }])}
        >
          + Usar un apartado
        </button>
      )}
    </>
  )
}
