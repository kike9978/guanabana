import { useState } from 'react'
import { FieldError, FieldNote } from '../../components/fields'
import { FooterHint, Panel } from '../../components/hud'
import { removePlanItem, updatePlanItem } from '../../db/plan'
import type { PlanItem } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { isoToDate } from '../../lib/dates'
import { formatDate } from '../../lib/format'
import { PLAN_ASAP_MONTHS, priceMin, windowEnd, type ItemResult } from '../../lib/plan'
import { ApartarForm } from './ApartarForm'
import { BuyForm } from './BuyForm'
import { amountLine, fundingLine, money, whenLine } from './shared'

function windowLine(item: PlanItem, window: NonNullable<ItemResult['window']>): string {
  const start = formatDate(isoToDate(item.target_date!))
  const end = formatDate(windowEnd(item, new Date())!)
  if (window.allFit) return `Alcanza cualquier día entre el ${start} y el ${end}.`
  if (window.firstFit) return `Alcanza desde el ${formatDate(window.firstFit)}. Antes faltaría dinero.`
  return `No alcanza en ninguna fecha entre el ${start} y el ${end}.`
}

export function ItemDossier({
  data,
  item,
  result,
  bought,
  onEdit,
  onClose,
}: {
  data: MoneyData
  item: PlanItem
  result: ItemResult | undefined
  bought: boolean
  onEdit: () => void
  onClose: () => void
}) {
  const [buying, setBuying] = useState(false)
  const [apartar, setApartar] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = (action: () => Promise<void>) => action().catch(() => setError('No se pudo guardar. Intenta de nuevo.'))

  const closeVerb = (
    <button type="button" className="panel-verb" onClick={onClose}>
      Cerrar
    </button>
  )

  if (buying) {
    return (
      <Panel title={`Ya lo compré · ${item.name}`} aside={closeVerb}>
        <BuyForm data={data} item={item} result={result} onDone={() => setBuying(false)} />
      </Panel>
    )
  }

  if (apartar) {
    return (
      <Panel title={`Apartar para esto · ${item.name}`} aside={closeVerb}>
        <ApartarForm data={data} item={item} result={result} onDone={() => setApartar(false)} />
      </Panel>
    )
  }

  const funding = fundingLine(data, item)
  return (
    <Panel title={item.name} aside={closeVerb}>
      <div className="stat-list">
        <div className="readout">
          <span className="dim">{whenLine(item, result)}</span>
          <span className="mono">{amountLine(item)}</span>
        </div>
        {funding && <FieldNote>{funding}</FieldNote>}
        {result?.window && <FieldNote>{windowLine(item, result.window)}</FieldNote>}
        {result?.lowestAtMin != null && priceMin(item) !== null && (
          <FieldNote>{`Si cuesta ${money(priceMin(item)!)}, te quedarían ${money(result.lowestAtMin)} en tu punto más bajo.`}</FieldNote>
        )}
      </div>
      {bought ? (
        <FooterHint>Ya lo compraste. Si borras ese movimiento, el deseo vuelve a tu lista.</FooterHint>
      ) : item.status === 'dropped' ? (
        <FooterHint>Lo descartaste. No cuenta en tu plan.</FooterHint>
      ) : !item.enabled ? (
        <FooterHint>Está apagado. Actívalo para ver si alcanza.</FooterHint>
      ) : result && result.date ? (
        <table className="roster roster-stack requirements">
          <thead>
            <tr>
              <th scope="col">Concepto</th>
              <th scope="col" className="num">Requerido</th>
              <th scope="col" className="num">Proyectado</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="roster-title">
                Costo
                <span className="row-sub">{formatDate(result.date)}</span>
              </td>
              <td className="num mono" data-label="Requerido">{money(item.amount)}</td>
              <td className="num mono" data-label="Proyectado">—</td>
            </tr>
            {result.draws.map((draw) => (
              <tr key={draw.bucket.uuid}>
                <td className="roster-title">
                  De {draw.bucket.name}
                  {draw.granted < draw.requested && <span className="row-sub text-amber">{`Solo tendría ${money(draw.granted)} ese día`}</span>}
                </td>
                <td className="num mono" data-label="Requerido">{money(draw.requested)}</td>
                <td className={`num mono${draw.granted < draw.requested ? ' text-amber' : ''}`} data-label="Proyectado">{money(draw.granted)}</td>
              </tr>
            ))}
            <tr>
              <td className="roster-title">
                De Disponible real
                <span className="row-sub">Con los deseos de arriba</span>
              </td>
              <td className="num mono" data-label="Requerido">{money(result.fromAvailable)}</td>
              <td className={`num mono${result.before < result.fromAvailable ? ' text-heat' : ''}`} data-label="Proyectado">{money(result.before)}</td>
            </tr>
            <tr>
              <td className="roster-title">Después de comprar</td>
              <td className="num mono" data-label="Requerido">0 o más</td>
              <td className={`num mono${result.after < 0 ? ' text-heat' : ''}`} data-label="Proyectado">{money(result.after)}</td>
            </tr>
            {result.lowest && (
              <tr>
                <td className="roster-title">
                  Punto más bajo después
                  <span className="row-sub">{formatDate(result.lowest.date)}</span>
                </td>
                <td className="num mono" data-label="Requerido">0 o más</td>
                <td className={`num mono${result.lowest.available < 0 ? ' text-heat' : ''}`} data-label="Proyectado">{money(result.lowest.available)}</td>
              </tr>
            )}
            {result.card && (
              <tr>
                <td className="roster-title">Deuda en {result.card.card.name}</td>
                <td className="num mono" data-label="Hoy">{money(result.card.card.current_balance)}</td>
                <td className="num mono" data-label="Después">{money(result.card.debtAfter)}</td>
              </tr>
            )}
          </tbody>
        </table>
      ) : (
        <FooterHint>{`Con tus ingresos y pagos, no alcanza en los próximos ${PLAN_ASAP_MONTHS} meses. Puedes bajar el monto, usar apartados o ponerle fecha.`}</FooterHint>
      )}
      {result?.status === 'short' && result.date && (
        <FooterHint>{`Con este deseo faltarían ${money(result.short)} el ${formatDate(result.lowest!.date)}.`}</FooterHint>
      )}
      {!bought && (
        <div className="verb-row">
          {item.status === 'planned' && (
            <>
              <button type="button" className="verb-button verb-primary" onClick={() => setBuying(true)}>
                <span className="key-glyph">A</span>
                Ya lo compré
              </button>
              <button type="button" className="verb-button" onClick={onEdit}>
                <span className="key-glyph">E</span>
                Editar
              </button>
              <button type="button" className="verb-button" onClick={() => setApartar(true)}>
                <span className="key-glyph">P</span>
                Apartar para esto
              </button>
              <button type="button" className="verb-button" onClick={() => void run(() => updatePlanItem(item, { status: 'dropped' }))}>
                <span className="key-glyph">D</span>
                Descartar
              </button>
            </>
          )}
          {item.status === 'dropped' && (
            <button type="button" className="verb-button" onClick={() => void run(() => updatePlanItem(item, { status: 'planned' }))}>
              <span className="key-glyph">R</span>
              Restaurar
            </button>
          )}
          {confirming ? (
            <button type="button" className="verb-button text-heat" onClick={() => void run(() => removePlanItem(item)).then(onClose)}>
              <span className="key-glyph">X</span>
              Confirmar quitar
            </button>
          ) : (
            <button type="button" className="verb-button" onClick={() => setConfirming(true)}>
              <span className="key-glyph">X</span>
              Quitar
            </button>
          )}
        </div>
      )}
      {error && <FieldError>{error}</FieldError>}
    </Panel>
  )
}
