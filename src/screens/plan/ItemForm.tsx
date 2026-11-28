import { useState, type FormEvent } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../../components/fields'
import type { AddPrefill } from '../../app/navigation'
import { selectable } from '../../db/accounts'
import { addPlanItem, updatePlanItem, type PlanItemFields } from '../../db/plan'
import type { BucketDraw, PlanItem } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { bucketBalance } from '../../lib/buckets'
import { categoryOptions } from '../../lib/categories'
import { dateToIso, todayIso } from '../../lib/dates'
import { MSI_TERMS } from '../../lib/msi'
import { moneyInput, parseMoney } from '../../lib/parseAmount'
import { PLAN_MAX_MONTHS } from '../../lib/plan'
import { DrawLines } from './parts'
import { money, MSI_NONE } from './shared'

function addMonths(date: Date, months: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + months, date.getDate(), 12)
}

export function ItemForm({
  data,
  item,
  items,
  draft,
  onDone,
}: {
  data: MoneyData
  item: PlanItem | null
  items: PlanItem[]
  /** Values for a new wish, from Gasto or a one-time bill. Ignored when editing. */
  draft?: AddPrefill
  onDone: (uuid: string | null) => void
}) {
  const start = item ? undefined : draft
  const [name, setName] = useState(item?.name ?? start?.notes ?? '')
  const [amount, setAmount] = useState(item ? moneyInput(item.amount) : start?.amount !== undefined ? moneyInput(start.amount) : '')
  const [price, setPrice] = useState<'exact' | 'range'>(item?.amount_min != null ? 'range' : 'exact')
  const [amountMin, setAmountMin] = useState(item?.amount_min != null ? moneyInput(item.amount_min) : '')
  const [when, setWhen] = useState<'date' | 'window' | 'asap'>(item && !item.target_date ? 'asap' : item?.target_date_end ? 'window' : 'date')
  const [date, setDate] = useState(item?.target_date ?? (start?.date && start.date > todayIso() ? start.date : todayIso()))
  const [dateEnd, setDateEnd] = useState(item?.target_date_end ?? '')
  const [cardId, setCardId] = useState(item?.payment_method === 'credit_card' ? (item.card_id ?? '') : (start?.cc_id ?? ''))
  const [msiMonths, setMsiMonths] = useState(item?.msi_months ?? MSI_NONE)
  const [categoryId, setCategoryId] = useState(item?.category_id ?? start?.category_id ?? '')
  const [draws, setDraws] = useState((item?.bucket_draws ?? []).map((d) => ({ bucket_id: d.bucket_id, amount: moneyInput(d.amount) })))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const cards = selectable(data.cards, [cardId])

  async function submit(event: FormEvent) {
    event.preventDefault()
    const value = parseMoney(amount)
    const low = price === 'range' ? parseMoney(amountMin) : null
    if (!name.trim()) return setError('Ponle nombre a tu deseo.')
    if (price === 'range' && (low === null || low <= 0)) return setError('Escribe el monto mínimo.')
    if (value === null || value <= 0) return setError(price === 'range' ? 'Escribe el monto máximo.' : 'Escribe un monto mayor a cero.')
    if (low !== null && low >= value) return setError('El mínimo tiene que ser menor que el máximo.')
    if (when === 'date' && !date) return setError('Elige una fecha o marca lo antes posible.')
    if (when === 'window' && (!date || !dateEnd)) return setError('Elige desde y hasta cuándo.')
    if (when === 'window' && dateEnd <= date) return setError('La fecha final tiene que ser después de la inicial.')
    if (when === 'window' && dateEnd > dateToIso(addMonths(new Date(), PLAN_MAX_MONTHS))) return setError(`El plan mira hasta ${PLAN_MAX_MONTHS} meses. Elige una fecha final más cercana.`)
    const parsed: BucketDraw[] = []
    for (const draw of draws) {
      const drawValue = parseMoney(draw.amount || '0')
      if (drawValue === null || drawValue < 0) return setError('Revisa los montos de los apartados.')
      if (drawValue > 0) parsed.push({ bucket_id: draw.bucket_id, amount: drawValue })
    }
    if (parsed.reduce((sum, d) => sum + d.amount, 0) > value) return setError('Los apartados suman más que el deseo.')
    const fields: PlanItemFields = {
      name: name.trim(),
      amount: value,
      amount_min: low,
      target_date: when === 'asap' ? null : date,
      target_date_end: when === 'window' ? dateEnd : null,
      enabled: item?.enabled ?? true,
      payment_method: cardId ? 'credit_card' : 'bank',
      card_id: cardId || null,
      msi_months: cardId && msiMonths !== MSI_NONE ? msiMonths : null,
      category_id: categoryId || null,
      bucket_draws: parsed,
      notes: item?.notes ?? '',
    }
    setSaving(true)
    try {
      if (item) {
        await updatePlanItem(item, fields)
        onDone(item.uuid)
      } else {
        onDone((await addPlanItem(items, fields)).uuid)
      }
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <TextField label="Qué quieres" value={name} onChange={(v) => { setName(v); setError(null) }} placeholder="Ej. Laptop" autoFocus={!item} />
      <ChoiceField
        label="Precio"
        value={price}
        onChange={(v) => { setPrice(v); setError(null) }}
        options={[
          { value: 'exact', label: 'Exacto' },
          { value: 'range', label: 'Entre' },
        ]}
      />
      {price === 'range' ? (
        <>
          <div className="field-row">
            <AmountField label="Mínimo (MXN)" value={amountMin} onChange={(v) => { setAmountMin(v); setError(null) }} />
            <AmountField label="Máximo (MXN)" value={amount} onChange={(v) => { setAmount(v); setError(null) }} />
          </div>
          <FieldNote>El plan usa el máximo, para ir a la segura.</FieldNote>
        </>
      ) : (
        <AmountField label="Monto (MXN)" value={amount} onChange={(v) => { setAmount(v); setError(null) }} />
      )}
      <ChoiceField
        label="Cuándo"
        value={when}
        onChange={(v) => { setWhen(v); setError(null) }}
        options={[
          { value: 'date', label: 'En una fecha' },
          { value: 'window', label: 'Entre fechas' },
          { value: 'asap', label: 'Lo antes posible' },
        ]}
      />
      {when === 'date' && <TextField label="Fecha" type="date" value={date} onChange={setDate} mono />}
      {when === 'window' && (
        <>
          <div className="field-row">
            <TextField label="Desde" type="date" value={date} onChange={(v) => { setDate(v); setError(null) }} mono />
            <TextField label="Hasta" type="date" value={dateEnd} onChange={(v) => { setDateEnd(v); setError(null) }} mono />
          </div>
          <FieldNote>El plan lo pone el primer día y revisa si también alcanza en cada ingreso hasta el último.</FieldNote>
        </>
      )}
      {cards.length > 0 && (
        <SelectField
          label="Pagar con"
          value={cardId}
          onChange={setCardId}
          options={[{ value: '', label: 'Banco o efectivo' }, ...cards.map((c) => ({ value: c.uuid, label: `Tarjeta ${c.name}` }))]}
        />
      )}
      {cardId && (
        <ChoiceField
          label="Meses sin intereses"
          value={String(msiMonths)}
          onChange={(v) => setMsiMonths(Number(v))}
          options={[{ value: String(MSI_NONE), label: 'No' }, ...MSI_TERMS.map((term) => ({ value: String(term), label: String(term) }))]}
        />
      )}
      <SelectField
        label="Categoría"
        value={categoryId}
        onChange={setCategoryId}
        options={[{ value: '', label: 'Sin categoría' }, ...categoryOptions(data.categories, 'expense', [categoryId])]}
      />
      <h3 className="field-label">Usar apartados</h3>
      <DrawLines data={data} draws={draws} onChange={setDraws} noteFor={(id) => `Hoy tiene ${money(bucketBalance(data.buckets.find((b) => b.uuid === id)!, data.bucketMoves))}`} />
      <FieldNote>
        {cardId
          ? 'Con tarjeta, lo del apartado cubre los cargos conforme entran a tu corte.'
          : 'Opcional. El plan usa lo que tendría el apartado en esa fecha, con tus reglas y aportes.'}
      </FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={item ? 'Guardar deseo' : 'Agregar deseo'} saving={saving} onCancel={() => onDone(item?.uuid ?? null)} />
    </form>
  )
}
