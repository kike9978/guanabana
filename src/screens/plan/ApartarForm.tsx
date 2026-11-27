import { useState, type FormEvent } from 'react'
import { ChoiceField, FieldError, FieldNote, FormActions, TextField } from '../../components/fields'
import { FooterHint } from '../../components/hud'
import { apartarForWish } from '../../db/plan'
import type { IncomeSlot, PlanItem, SavingsBucket } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { targetPace } from '../../lib/buckets'
import { incomeSlots } from '../../lib/incomeRules'
import { dateToIso, isoToDate } from '../../lib/dates'
import { formatDate } from '../../lib/format'
import { roundMoney } from '../../lib/money'
import { type ItemResult } from '../../lib/plan'
import { moneySnapshot } from '../../lib/snapshot'
import { money } from './shared'

export function ApartarForm({ data, item, result, onDone }: { data: MoneyData; item: PlanItem; result: ItemResult | undefined; onDone: () => void }) {
  const drawn = roundMoney(item.bucket_draws.reduce((sum, draw) => sum + draw.amount, 0))
  const target = roundMoney(Math.max(0, item.amount - drawn))
  const when = item.target_date ?? (result?.date ? dateToIso(result.date) : null)
  const [name, setName] = useState(item.name)
  const [withPace, setWithPace] = useState(target > 0 && when !== null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const draft = { uuid: '', updated_at: '', name, rule_type: 'custom' as const, target, target_date: when, account_id: null }
  const pace = when && target > 0 ? targetPace(draft as SavingsBucket, 0, data.recurring, new Date()) : null
  const slot: IncomeSlot = incomeSlots(data.recurring).length > 1 ? 'both' : 'first'
  const available = moneySnapshot(data, new Date()).breakdown.total

  if (target <= 0) {
    return (
      <>
        <FooterHint>Tus apartados ya cubren este deseo.</FooterHint>
        <button type="button" className="panel-verb" onClick={onDone}>
          Cerrar
        </button>
      </>
    )
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return setError('Ponle un nombre al apartado.')
    if (data.buckets.some((bucket) => !bucket.archived && bucket.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      return setError('Ya tienes un apartado con ese nombre.')
    }
    setSaving(true)
    try {
      await apartarForWish(data.buckets, item, {
        name: trimmed,
        target,
        targetDate: when,
        perIncome: withPace ? (pace?.perIncome ?? null) : null,
        income: slot,
      })
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <TextField label="Nombre del apartado" value={name} onChange={(v) => { setName(v); setError(null) }} autoFocus />
      <FieldNote>
        {`Meta ${money(target)}${when ? ` · ${formatDate(isoToDate(when))}` : ''}. El dinero sigue en tu banco hasta que lo apartes. Tu Disponible real hoy sigue en ${money(available)}.`}
      </FieldNote>
      {pace?.perIncome ? (
        <ChoiceField
          label="Aporte planeado"
          value={withPace ? 'yes' : 'no'}
          onChange={(v) => setWithPace(v === 'yes')}
          options={[
            { value: 'yes', label: `${money(pace.perIncome)} por ingreso` },
            { value: 'no', label: 'Sin aporte' },
          ]}
        />
      ) : (
        <FieldNote>Sin fecha o sin ingresos programados, el apartado no propone un aporte por ingreso.</FieldNote>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Crear apartado" saving={saving} onCancel={onDone} />
    </form>
  )
}
