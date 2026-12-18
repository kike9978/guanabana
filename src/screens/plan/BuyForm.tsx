import { useState, type FormEvent } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../../components/fields'
import { selectable } from '../../db/accounts'
import { buyPlanItem } from '../../db/plan'
import type { PlanItem, SavingsBucket } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { isLiquid } from '../../lib/accounts'
import { bucketBalance, homeAccount } from '../../lib/buckets'
import { categoryOptions } from '../../lib/categories'
import { todayIso } from '../../lib/dates'
import { roundMoney } from '../../lib/money'
import { MSI_TERMS, msiAmounts } from '../../lib/msi'
import { moneyInput, parseMoney } from '../../lib/parseAmount'
import type { ItemResult } from '../../lib/plan'
import { moneySnapshot } from '../../lib/snapshot'
import { DrawLines } from './parts'
import { money, MSI_NONE } from './shared'

export function BuyForm({ data, item, result, onDone }: { data: MoneyData; item: PlanItem; result: ItemResult | undefined; onDone: () => void }) {
  const today = new Date()
  const liquid = selectable(data.accounts).filter((a) => isLiquid(a) && a.currency === 'MXN')
  const cards = selectable(data.cards, [item.card_id])
  const initialSource = item.payment_method === 'credit_card' && item.card_id ? `card:${item.card_id}` : liquid[0] ? `account:${liquid[0].uuid}` : ''
  const [amount, setAmount] = useState(moneyInput(item.amount))
  const [date, setDate] = useState(todayIso())
  const [source, setSource] = useState(initialSource)
  const [msiMonths, setMsiMonths] = useState(item.msi_months ?? MSI_NONE)
  const [categoryId, setCategoryId] = useState(item.category_id ?? '')
  const [bringTo, setBringTo] = useState(liquid[0]?.uuid ?? '')
  const planned = result?.draws.map((d) => ({ bucket_id: d.bucket.uuid, amount: d.granted })) ?? item.bucket_draws
  const [draws, setDraws] = useState(planned.map((d) => ({ bucket_id: d.bucket_id, amount: moneyInput(d.amount) })))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const cardId = source.startsWith('card:') ? source.slice(5) : null
  const account = source.startsWith('account:') ? (liquid.find((a) => a.uuid === source.slice(8)) ?? null) : null
  const value = parseMoney(amount) ?? 0
  const costNow = cardId && msiMonths > MSI_NONE && value > 0 ? msiAmounts(value, msiMonths)[0] : value
  const available = (bucket: SavingsBucket) => {
    const home = homeAccount(bucket, data.accounts)
    const balance = bucketBalance(bucket, data.bucketMoves)
    return roundMoney(Math.max(0, home ? Math.min(balance, home.current_balance) : balance))
  }
  const parsed = draws.map((d) => ({ bucket: data.buckets.find((b) => b.uuid === d.bucket_id)!, amount: parseMoney(d.amount || '0') }))
  const drawTotal = roundMoney(parsed.reduce((sum, d) => sum + (d.amount ?? 0), 0))
  const needsBringTo = parsed.some((d) => (d.amount ?? 0) > 0 && homeAccount(d.bucket, data.accounts))
  const before = moneySnapshot(data, today).breakdown.total
  const after = roundMoney(before - costNow + drawTotal)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (value <= 0) return setError('Escribe el monto que pagaste.')
    if (!cardId && !account) return setError('Elige con qué pagaste.')
    if (date > todayIso()) return setError('La fecha no puede ser futura.')
    for (const draw of parsed) {
      if (draw.amount === null || draw.amount < 0) return setError('Revisa los montos de los apartados.')
      if (draw.amount > available(draw.bucket)) return setError(`${draw.bucket.name} tiene ${money(available(draw.bucket))} hoy.`)
    }
    if (drawTotal > costNow) {
      return setError(cardId ? `Hoy tu tarjeta reserva ${money(costNow)}. Usa hasta eso de tus apartados.` : 'Los apartados suman más que la compra.')
    }
    const to = account ?? liquid.find((a) => a.uuid === bringTo) ?? null
    if (needsBringTo && !to) return setError('Elige a qué cuenta traes el dinero del apartado.')
    setSaving(true)
    try {
      await buyPlanItem(
        {
          item,
          amount: value,
          date,
          account,
          cardId,
          msiMonths: cardId && msiMonths > MSI_NONE ? msiMonths : null,
          categoryId: categoryId || null,
          draws: parsed.map((d) => ({ bucket: d.bucket, amount: d.amount ?? 0 })),
          bringTo: to,
        },
        data.accounts,
        data.bucketMoves,
      )
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="field-row">
        <AmountField label="Pagaste (MXN)" value={amount} onChange={(v) => { setAmount(v); setError(null) }} autoFocus />
        <TextField label="Fecha" type="date" value={date} onChange={setDate} max={todayIso()} mono />
      </div>
      <SelectField
        label="Pagar con"
        value={source}
        onChange={setSource}
        options={[
          ...liquid.map((a) => ({ value: `account:${a.uuid}`, label: a.name })),
          ...cards.map((c) => ({ value: `card:${c.uuid}`, label: `Tarjeta ${c.name}` })),
        ]}
      />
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
      <DrawLines data={data} draws={draws} onChange={setDraws} noteFor={(id) => `Hoy tiene ${money(available(data.buckets.find((b) => b.uuid === id)!))}`} />
      {needsBringTo && cardId && (
        <SelectField label="Traer a" value={bringTo} onChange={setBringTo} options={liquid.map((a) => ({ value: a.uuid, label: a.name }))} />
      )}
      {cardId && item.bucket_draws.length > 0 && (
        <FieldNote>Con tarjeta solo se usa lo que tu tarjeta reserva hoy. El resto sigue en tus apartados.</FieldNote>
      )}
      <div className="stat-list">
        <div className="readout">
          <span className="dim">Disponible real hoy</span>
          <span className="mono">{money(before)}</span>
        </div>
        <div className="readout">
          <span className="dim">{cardId ? '− Lo que reserva tu tarjeta' : '− La compra'}</span>
          <span className="mono">{money(costNow)}</span>
        </div>
        {drawTotal > 0 && (
          <div className="readout">
            <span className="dim">+ De tus apartados</span>
            <span className="mono">{money(drawTotal)}</span>
          </div>
        )}
        <div className="readout">
          <span className="dim">= Disponible real después</span>
          <span className={`mono${after < 0 ? ' text-heat' : ''}`}>{money(after)}</span>
        </div>
        {parsed
          .filter((d) => (d.amount ?? 0) > 0)
          .map((d) => (
            <div key={d.bucket.uuid} className="readout">
              <span className="dim">{d.bucket.name}</span>
              <span className="mono">{`${money(bucketBalance(d.bucket, data.bucketMoves))} → ${money(roundMoney(bucketBalance(d.bucket, data.bucketMoves) - (d.amount ?? 0)))}`}</span>
            </div>
          ))}
      </div>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Registrar compra" saving={saving} onCancel={onDone} />
    </form>
  )
}
