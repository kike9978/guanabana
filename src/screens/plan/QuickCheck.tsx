import { useState } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, SelectField, TextField } from '../../components/fields'
import { FooterHint, Panel, type Tone } from '../../components/hud'
import { selectable } from '../../db/accounts'
import { addPlanItem, nextSortOrder } from '../../db/plan'
import type { BucketDraw, PlanItem, PlannedContribution } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { bucketsInLiquid } from '../../lib/buckets'
import { todayIso } from '../../lib/dates'
import { formatDate } from '../../lib/format'
import { MSI_TERMS } from '../../lib/msi'
import { parseMoney } from '../../lib/parseAmount'
import { projectPlan } from '../../lib/plan'
import { PROJECTION_HORIZON_DAYS, projectPurchase, type PurchaseResult } from '../../lib/projection'
import { DrawLines } from './parts'
import { money, MSI_NONE } from './shared'

export interface PlanAssumptions {
  incomeFactor: number
  extraExpenses: number
  dailySpend: number
  includeRules: boolean
}

function resultTone(result: PurchaseResult): Tone {
  if (result.after < 0 || result.lowest.available < 0) return 'shortfall'
  if (result.lowest.available < result.before * 0.1) return 'tight'
  return 'safe'
}

function verdict(result: PurchaseResult, amount: number): string {
  if (result.after < 0) return `Faltarían ${money(-result.after)} ese día`
  if (result.lowest.available < 0) return `Faltarían ${money(-result.lowest.available)} el ${formatDate(result.lowest.date)}`
  if (result.covered > 0 && result.covered >= amount) {
    return `Alcanza con ${result.draws.filter((d) => d.granted > 0).map((d) => d.bucket.name).join(' y ')} · tu Disponible real no cambia`
  }
  return `Alcanza · sobran ${money(result.lowest.available)}`
}

function drawNote(draw: PurchaseResult['draws'][number]): string | null {
  if (draw.granted >= draw.requested) return null
  return draw.balance < draw.requested ? `Hoy tiene ${money(draw.balance)}` : 'La compra ya está cubierta'
}

const heat = (value: number) => (value < 0 ? ' text-heat' : '')

/**
 * ¿Puedo comprarlo? at the top of Planear: one purchase checked against the same scenario and assumptions as the
 * plan below, first on its own and then on top of the active wishes. Nothing is saved until Agregar al plan.
 */
export function QuickCheck({
  data,
  items,
  contributions,
  assumptions,
  onAdded,
}: {
  data: MoneyData
  items: PlanItem[]
  contributions: PlannedContribution[]
  assumptions: PlanAssumptions
  onAdded: (uuid: string) => void
}) {
  const today = new Date()
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayIso())
  const [cardId, setCardId] = useState('')
  const [msiMonths, setMsiMonths] = useState(MSI_NONE)
  const [name, setName] = useState('')
  const [draws, setDraws] = useState<{ bucket_id: string; amount: string }[]>([])
  const [error, setError] = useState<string | null>(null)

  const value = parseMoney(amount)
  const cards = selectable(data.cards, [cardId])
  const ready = value !== null && value > 0 && Boolean(date)
  const bucketDraws: BucketDraw[] = draws
    .map((draw) => ({ bucket_id: draw.bucket_id, amount: parseMoney(draw.amount || '0') ?? 0 }))
    .filter((draw) => draw.amount > 0)
  const hasBuckets = data.buckets.some((bucket) => !bucket.archived)
  const day = date < todayIso() ? todayIso() : date
  const result = ready
    ? projectPurchase(data, today, {
        amount: value,
        date: day,
        cardId: cardId || null,
        msiMonths: cardId ? msiMonths : null,
        draws: bucketDraws,
        incomeFactor: assumptions.incomeFactor,
        extraExpenses: assumptions.extraExpenses,
        dailySpend: assumptions.dailySpend,
      })
    : null

  const fields = {
    name: name.trim() || (value ? `Compra de ${money(value)}` : ''),
    amount: value ?? 0,
    target_date: day,
    enabled: true,
    payment_method: cardId ? ('credit_card' as const) : ('bank' as const),
    card_id: cardId || null,
    msi_months: cardId && msiMonths !== MSI_NONE ? msiMonths : null,
    category_id: null,
    bucket_draws: bucketDraws,
    notes: '',
  }
  // The same purchase as the last wish, so it sees every active wish above it.
  const withPlan = result
    ? projectPlan(data, today, {
        items: [
          ...items,
          { ...fields, uuid: 'draft', updated_at: '', sort_order: nextSortOrder(items), status: 'planned', tx_id: null, source: 'manual' },
        ],
        contributions,
        includeRules: assumptions.includeRules,
        incomeFactor: assumptions.incomeFactor,
        extraExpenses: assumptions.extraExpenses,
        dailySpend: assumptions.dailySpend,
      })
    : null
  const planLowest = withPlan?.lowest ?? null
  // What Disponible real has to give on the day: the charge (or first MSI charge), less what the apartados cover.
  const charge = result ? (result.card?.nextPaymentRise ?? value ?? 0) : 0
  const required = result ? Math.max(0, charge - Math.min(result.covered, charge)) : 0
  const held = bucketsInLiquid(data.buckets, data.bucketMoves, data.accounts)
  const short = result ? Math.max(0, -Math.min(result.after, result.lowest.available, planLowest?.available ?? 0)) : 0

  async function add() {
    if (!ready || value === null) return setError('Escribe el monto y la fecha de la compra.')
    try {
      const item = await addPlanItem(items, fields)
      setAmount('')
      setName('')
      setDraws([])
      setError(null)
      onAdded(item.uuid)
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
    }
  }

  return (
    <Panel title="¿Puedo comprarlo?">
      <div className="form">
        <div className="field-row">
          <AmountField label="Monto (MXN)" value={amount} onChange={(v) => { setAmount(v); setError(null) }} />
          <TextField label="Fecha" type="date" value={date} onChange={setDate} mono />
        </div>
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
        {hasBuckets && (
          <>
            {draws.length > 0 && <h3 className="field-label">Usar apartados</h3>}
            <DrawLines data={data} draws={draws} onChange={setDraws} />
            {cardId && draws.length > 0 && <FieldNote>Con tarjeta, lo del apartado cubre los cargos conforme entran a tu corte.</FieldNote>}
          </>
        )}
      </div>

      {result && (
        <>
          <p className={`verdict tone-${resultTone(result)}`}>{verdict(result, value ?? 0)}</p>
          <table className="roster requirements">
            <thead>
              <tr>
                <th scope="col">Concepto</th>
                <th scope="col" className="num">Requerido</th>
                <th scope="col" className="num">Proyectado</th>
              </tr>
            </thead>
            <tbody>
              {result.draws.map((draw) => (
                <tr key={draw.bucket.uuid}>
                  <td>
                    De {draw.bucket.name}
                    {drawNote(draw) && <span className="row-sub text-amber">{drawNote(draw)}</span>}
                  </td>
                  <td className="num mono">{money(draw.requested)}</td>
                  <td className={`num mono${draw.granted < draw.requested ? ' text-amber' : ''}`}>{money(draw.granted)}</td>
                </tr>
              ))}
              <tr>
                <td>
                  Disponible real
                  <span className="row-sub">{formatDate(result.date)}</span>
                </td>
                <td className="num mono">{money(required)}</td>
                <td className={`num mono${result.before < required ? ' text-heat' : ''}`}>{money(result.before)}</td>
              </tr>
              <tr>
                <td>Después de comprar</td>
                <td className="num mono">0 o más</td>
                <td className={`num mono${heat(result.after)}`}>{money(result.after)}</td>
              </tr>
              <tr>
                <td>
                  Punto más bajo después
                  <span className="row-sub">{`${formatDate(result.lowest.date)} · revisado ${PROJECTION_HORIZON_DAYS} días`}</span>
                </td>
                <td className="num mono">0 o más</td>
                <td className={`num mono${heat(result.lowest.available)}`}>{money(result.lowest.available)}</td>
              </tr>
              {planLowest && items.some((item) => item.enabled && item.status === 'planned') && (
                <tr>
                  <td>
                    Con tus deseos activos
                    <span className="row-sub">{`Punto más bajo · ${formatDate(planLowest.date)}`}</span>
                  </td>
                  <td className="num mono">0 o más</td>
                  <td className={`num mono${heat(planLowest.available)}`}>{money(planLowest.available)}</td>
                </tr>
              )}
              {result.card && (
                <tr>
                  <td>
                    Deuda en {result.card.card.name}
                    <span className="row-sub">
                      {`Tu próximo pago sube ${money(result.card.nextPaymentRise)}`}
                      {msiMonths !== MSI_NONE ? ` · ${msiMonths} MSI` : ''}
                    </span>
                  </td>
                  <td className="num mono">{money(result.card.card.current_balance)}</td>
                  <td className="num mono">{money(result.card.debtAfter)}</td>
                </tr>
              )}
              {result.draws.length === 0 && (
                <tr>
                  <td>
                    Apartados en banco y efectivo
                    <span className="row-sub">
                      {short === 0 ? 'No cambian' : held >= short ? 'Alcanzarían a cubrir la diferencia' : 'No alcanzan a cubrir la diferencia'}
                    </span>
                  </td>
                  <td className="num mono">{short > 0 ? money(short) : '—'}</td>
                  <td className="num mono">{money(held)}</td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="form">
            <TextField label="Nombre" value={name} onChange={setName} placeholder={`Compra de ${money(value ?? 0)}`} />
            <div className="verb-row">
              <button type="button" className="verb-button" onClick={() => void add()}>
                <span className="key-glyph">S</span>
                Agregar al plan
              </button>
            </div>
            {error && <FieldError>{error}</FieldError>}
          </div>
        </>
      )}
      <FooterHint>
        {!result
          ? 'Escribe un monto y una fecha. Usa el escenario y los supuestos de abajo.'
          : short > 0
            ? 'Puedes mover la fecha, bajar el monto o usar apartados. Nada se guarda hasta que lo agregues o lo registres.'
            : 'Suma tus ingresos programados y resta pagos fijos, cuotas, tu gasto diario y apartados. No registra nada.'}
        {result && result.unknownIncome > 0 ? ' Los ingresos sin monto no se cuentan.' : ''}
      </FooterHint>
      {cards.length === 0 && result && <FieldNote>Sin tarjetas, la compra sale de banco o efectivo.</FieldNote>}
    </Panel>
  )
}
