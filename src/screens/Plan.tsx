import { useState, type ReactNode } from 'react'
import type { AddPrefill } from '../app/navigation'
import { FieldError, FieldNote, RangeField } from '../components/fields'
import { FooterHint, GradeCard, Panel } from '../components/hud'
import { useDossierSheet, useScrollIntoView } from '../components/mobile'
import { swapPlanOrder, updatePlanItem } from '../db/plan'
import type { PlanItem, PlannedContribution } from '../db/types'
import type { MoneyData } from '../db/useMoneyData'
import { useRecords } from '../db/useRecords'
import { scheduledMonthlyIncome } from '../lib/budgets'
import { formatAmount, formatDate } from '../lib/format'
import { isBought, projectPlan, sortItems } from '../lib/plan'
import { habitualDailySpend, INCOME_SCENARIOS, type IncomeScenarioId } from '../lib/projection'
import { BucketsPanel } from './plan/BucketsPanel'
import { QuickCheck } from './plan/QuickCheck'
import { ItemDossier } from './plan/ItemDossier'
import { ItemForm } from './plan/ItemForm'
import { StatusCell } from './plan/parts'
import { amountLine, DAILY_STEP, EXTRA_STEP, fundingLine, INCOME_STEP, money, NEW_ITEM, planTone, whenLine } from './plan/shared'

/** `wish` (from Gasto or a one-time bill) opens the new-wish form with those values. */
export function Plan({ data, header, wish }: { data: MoneyData; header: ReactNode; wish?: AddPrefill }) {
  const today = new Date()
  const items = useRecords<PlanItem>('plan_items') ?? []
  const contributions = useRecords<PlannedContribution>('planned_contributions') ?? []
  const includeRules = data.settings?.plan?.include_rules ?? true
  const scheduledMonthly = scheduledMonthlyIncome(data.recurring)
  const habit = habitualDailySpend(data.transactions, today)
  const [incomeMonthly, setIncomeMonthly] = useState(scheduledMonthly)
  const [dailySpend, setDailySpend] = useState(Math.round(habit.perDay / DAILY_STEP) * DAILY_STEP)
  const [extra, setExtra] = useState(0)
  const [scenario, setScenario] = useState<IncomeScenarioId>('base')
  const [selected, setSelected] = useState<string | null>(wish ? NEW_ITEM : null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dossierRef = useDossierSheet(selected, () => setSelected(null))
  const formRef = useScrollIntoView(selected === NEW_ITEM ? NEW_ITEM : null)

  const incomeFactor = scheduledMonthly > 0 ? incomeMonthly / scheduledMonthly : 1
  const results = INCOME_SCENARIOS.map((s) => ({
    ...s,
    result: projectPlan(data, today, { items, contributions, includeRules, incomeFactor: incomeFactor * s.factor, extraExpenses: extra, dailySpend }),
  }))
  const chosen = results.find((r) => r.id === scenario)!.result
  const chosenFactor = results.find((r) => r.id === scenario)!.factor
  const byId = new Map(chosen.items.map((r) => [r.item.uuid, r]))
  const sorted = sortItems(items)
  const open = sorted.filter((item) => item.status === 'planned' && !isBought(item, data.transactions))
  const bought = sorted.filter((item) => isBought(item, data.transactions))
  const dropped = sorted.filter((item) => item.status === 'dropped' && !isBought(item, data.transactions))
  const selectedItem = items.find((item) => item.uuid === selected) ?? null
  const creating = selected === NEW_ITEM
  const tone = planTone(chosen)
  const run = (action: () => Promise<void>) => action().catch(() => setError('No se pudo guardar. Intenta de nuevo.'))

  const select = (uuid: string | null) => {
    setSelected(uuid === selected ? null : uuid)
    setEditing(false)
  }

  const roster = (rows: PlanItem[], reorder: boolean) => (
    <div className="roster-fit">
      <table className="roster roster-stack">
        <tbody>
          {rows.map((item, index) => (
            <tr
              key={item.uuid}
              className={`roster-row${item.enabled && item.status === 'planned' ? '' : ' dim'}`}
              aria-selected={item.uuid === selected}
              tabIndex={0}
              onClick={() => select(item.uuid)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') select(item.uuid)
              }}
            >
              <td className="roster-title">
                {item.name}
                <span className="row-sub">{[whenLine(item, byId.get(item.uuid)), fundingLine(data, item)].filter(Boolean).join(' · ')}</span>
              </td>
              <td className="num mono" data-label="Monto">{amountLine(item)}</td>
              <td data-label="Estado">{reorder ? <StatusCell item={item} result={byId.get(item.uuid)} /> : <span className="dim">{item.status === 'dropped' ? 'Descartado' : 'Comprado'}</span>}</td>
              <td className="row-actions" onClick={(event) => event.stopPropagation()}>
                {reorder && (
                  <span className="panel-verbs">
                    <button type="button" className="panel-verb" role="switch" aria-checked={item.enabled} onClick={() => void run(() => updatePlanItem(item, { enabled: !item.enabled }))}>
                      {item.enabled ? 'Activo' : 'Apagado'}
                    </button>
                    <button type="button" className="panel-verb" aria-label="Subir" disabled={index === 0} onClick={() => void run(() => swapPlanOrder(item, rows[index - 1]))}>
                      ‹
                    </button>
                    <button type="button" className="panel-verb" aria-label="Bajar" disabled={index === rows.length - 1} onClick={() => void run(() => swapPlanOrder(item, rows[index + 1]))}>
                      ›
                    </button>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <div className="stage-grid">
      <div className="stage-main">
        {header}
        <QuickCheck
          data={data}
          items={items}
          contributions={contributions}
          assumptions={{ incomeFactor: incomeFactor * chosenFactor, extraExpenses: extra, dailySpend, includeRules }}
          onAdded={(uuid) => {
            setSelected(uuid)
            setEditing(false)
          }}
        />
        <Panel title="Punto más bajo con tu plan">
          <p className={`hero-figure tone-${tone}`}>
            {formatAmount(chosen.lowest.available)}
            <span className="hero-currency">MXN</span>
          </p>
          <FooterHint>
            {chosen.items.length === 0
              ? 'Sin deseos activos, es tu proyección con tus pagos y reglas.'
              : chosen.lowest.available < 0
                ? `Con este plan faltarían ${money(-chosen.lowest.available)} el ${formatDate(chosen.lowest.date)}.`
                : `El ${formatDate(chosen.lowest.date)}, con tus deseos activos y tus reglas de ahorro.`}
          </FooterHint>
          <div className="verb-row">
            <button type="button" className="verb-button" onClick={() => select(NEW_ITEM)}>
              <span className="key-glyph">N</span>
              Agregar deseo
            </button>
          </div>
        </Panel>

        <Panel title="Lista de deseos">
          {open.length === 0 ? <FooterHint>Agrega lo que quieres comprar y mira cuándo te alcanza.</FooterHint> : roster(open, true)}
          {error && <FieldError>{error}</FieldError>}
        </Panel>

        <div className="grade-row">
          {results.map((s) => (
            <GradeCard
              key={s.id}
              grade={s.grade}
              title={`${s.title} · ingreso ×${s.factor}`}
              value={money(s.result.lowest.available)}
              meta={`Punto más bajo · ${formatDate(s.result.lowest.date)}`}
              tone={planTone(s.result)}
              selected={scenario === s.id}
              onSelect={() => setScenario(s.id)}
            />
          ))}
        </div>

        <BucketsPanel data={data} result={chosen} contributions={contributions} includeRules={includeRules} />

        <Panel title="Supuestos">
          <div className="form">
            {scheduledMonthly > 0 ? (
              <RangeField
                label="Ingreso esperado al mes"
                value={incomeMonthly}
                display={money(incomeMonthly)}
                min={0}
                max={Math.ceil((scheduledMonthly * 2) / INCOME_STEP) * INCOME_STEP}
                step={INCOME_STEP}
                onChange={setIncomeMonthly}
              />
            ) : (
              <FieldNote>Sin montos en tus días de ingreso, el plan no suma ingresos futuros. Agrégalos en Pagos programados.</FieldNote>
            )}
            <RangeField
              label="Gasto diario habitual"
              value={dailySpend}
              display={money(dailySpend)}
              min={0}
              max={Math.max(200_000, Math.ceil((habit.perDay * 3) / 10_000) * 10_000)}
              step={DAILY_STEP}
              onChange={setDailySpend}
            />
            <RangeField label="Gastos extra en el plan" value={extra} display={money(extra)} min={0} max={2_000_000} step={EXTRA_STEP} onChange={setExtra} />
          </div>
        </Panel>

        {(bought.length > 0 || dropped.length > 0) && (
          <Panel title="Comprados y descartados">{roster([...bought, ...dropped], false)}</Panel>
        )}

        <FooterHint>
          Nada de esto aparta ni gasta. Solo Ya lo compré registra el movimiento.
          {chosen.unknownIncome > 0 ? ' Los ingresos sin monto no se cuentan.' : ''}
        </FooterHint>
      </div>

      {creating || (selectedItem && editing) ? (
        <aside ref={dossierRef} className="dossier dossier-sheet" tabIndex={-1} aria-label={creating ? 'Nuevo deseo' : 'Editar deseo'}>
          <div ref={formRef}>
            <Panel title={creating ? 'Nuevo deseo' : `Editar · ${selectedItem!.name}`}>
              <ItemForm
                key={selectedItem?.uuid ?? NEW_ITEM}
                data={data}
                item={creating ? null : selectedItem}
                draft={creating ? wish : undefined}
                items={items}
                onDone={(uuid) => {
                  setEditing(false)
                  setSelected(uuid)
                }}
              />
            </Panel>
          </div>
        </aside>
      ) : selectedItem ? (
        <aside ref={dossierRef} className="dossier dossier-sheet" tabIndex={-1} aria-label={selectedItem.name}>
          <ItemDossier
            key={selectedItem.uuid}
            data={data}
            item={selectedItem}
            result={byId.get(selectedItem.uuid)}
            bought={isBought(selectedItem, data.transactions)}
            onEdit={() => setEditing(true)}
            onClose={() => setSelected(null)}
          />
        </aside>
      ) : (
        <aside className="dossier" aria-label="Disponible real por ingreso">
          <Panel title="Disponible real por ingreso">
            <table className="roster">
              <thead>
                <tr>
                  <th scope="col">Fecha</th>
                  <th scope="col" className="num">Sin deseos</th>
                  <th scope="col" className="num">Con deseos</th>
                </tr>
              </thead>
              <tbody>
                {chosen.points.map((point, index) => (
                  <tr key={point.date.getTime()}>
                    <td className="mono dim wrap">
                      {formatDate(point.date)}
                      {index === 0 && <span className="row-sub">Hoy</span>}
                    </td>
                    <td className={`num mono${point.base < 0 ? ' text-heat' : ''}`}>{formatAmount(point.base)}</td>
                    <td className={`num mono${point.available < 0 ? ' text-heat' : ''}`}>{formatAmount(point.available)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <FooterHint>
              {includeRules
                ? 'Montos en MXN. Cada fila ya descuenta tus pagos y lo que tus reglas apartarían ese día.'
                : 'Montos en MXN. Cada fila ya descuenta tus pagos. Las reglas de ahorro no se incluyen.'}
            </FooterHint>
          </Panel>
        </aside>
      )}
    </div>
  )
}
