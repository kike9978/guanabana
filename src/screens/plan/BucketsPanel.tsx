import { useState, type FormEvent } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, SelectField } from '../../components/fields'
import { FooterHint, Panel, StatBar } from '../../components/hud'
import { addPlannedContribution, makeContributionARule, removePlannedContribution, setContributionEnabled, setPlanSettings } from '../../db/plan'
import type { IncomeSlot, PlannedContribution } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { formatDate } from '../../lib/format'
import { roundMoney } from '../../lib/money'
import { parseMoney } from '../../lib/parseAmount'
import type { PlanResult } from '../../lib/plan'
import { moneySnapshot } from '../../lib/snapshot'
import { bucketName, money, SLOT_LABEL, SLOT_OPTIONS } from './shared'

export function ContributionForm({ data, onDone }: { data: MoneyData; onDone: () => void }) {
  const buckets = data.buckets.filter((b) => !b.archived)
  const [bucketId, setBucketId] = useState(buckets[0]?.uuid ?? '')
  const [amount, setAmount] = useState('')
  const [slot, setSlot] = useState<IncomeSlot>('both')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const value = parseMoney(amount)
    if (!bucketId) return setError('Elige un apartado.')
    if (value === null || value <= 0) return setError('Escribe un monto mayor a cero.')
    setSaving(true)
    try {
      await addPlannedContribution({ bucket_id: bucketId, amount: value, income_slot: slot })
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="field-row">
        <SelectField label="Apartado" value={bucketId} onChange={setBucketId} options={buckets.map((b) => ({ value: b.uuid, label: b.name }))} />
        <AmountField label="Por ingreso (MXN)" value={amount} onChange={(v) => { setAmount(v); setError(null) }} autoFocus />
      </div>
      <ChoiceField label="Con qué ingreso" value={slot} onChange={setSlot} options={SLOT_OPTIONS} />
      <FieldNote>Solo cuenta en el plan. No aparta nada hasta que tú lo hagas en Ahorro. Se detiene al llegar a la meta.</FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Agregar aporte" saving={saving} onCancel={onDone} />
    </form>
  )
}

export function BucketsPanel({
  data,
  result,
  contributions,
  includeRules,
}: {
  data: MoneyData
  result: PlanResult
  contributions: PlannedContribution[]
  includeRules: boolean
}) {
  const [adding, setAdding] = useState(false)
  const [ruling, setRuling] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ruleRow = contributions.find((row) => row.uuid === ruling)
  const ruleBucket = data.buckets.find((bucket) => bucket.uuid === ruleRow?.bucket_id && bucket.rule_type === 'custom' && !bucket.archived)
  const run = (action: () => Promise<void>) => action().catch(() => setError('No se pudo guardar. Intenta de nuevo.'))
  const rows = result.buckets.filter((row) => row.today !== 0 || row.end !== 0 || row.bucket.target)
  const scale = Math.max(1, ...rows.map((row) => Math.max(row.end, row.today, row.bucket.target ?? 0)))
  const endLabel = formatDate(result.horizon)

  return (
    <Panel title="Apartados proyectados">
      {data.settings && (
        <ChoiceField
          label="Incluir reglas de ahorro"
          value={includeRules ? 'yes' : 'no'}
          onChange={(v) => void run(() => setPlanSettings(data.settings!, { include_rules: v === 'yes' }))}
          options={[
            { value: 'yes', label: 'Sí' },
            { value: 'no', label: 'No' },
          ]}
        />
      )}
      {rows.length === 0 ? (
        <FooterHint>Sin apartados con saldo ni aportes en el plan.</FooterHint>
      ) : (
        <div className="stat-list">
          {rows.map((row) => {
            const target = row.bucket.target ?? 0
            const notes = [
              row.contributed > 0 ? `+${money(row.contributed)} de reglas y aportes` : '',
              row.drawn > 0 ? `−${money(row.drawn)} para deseos` : '',
              row.reachedOn ? `Meta el ${formatDate(row.reachedOn)}` : target > 0 && row.end < target ? `Faltarían ${money(roundMoney(target - row.end))} para la meta` : '',
            ].filter(Boolean)
            return (
              <div key={row.bucket.uuid}>
                <StatBar
                  label={row.bucket.name}
                  value={`${money(row.today)} → ${money(row.end)}`}
                  ratio={target > 0 ? row.end / target : row.end / scale}
                  marker={target > 0 ? row.today / target : row.today / scale}
                  tone={row.end < 0 ? 'shortfall' : 'safe'}
                />
                {notes.length > 0 && <span className="row-sub">{notes.join(' · ')}</span>}
              </div>
            )
          })}
        </div>
      )}
      <FooterHint>{`La línea marca el saldo de hoy; la barra, el saldo proyectado al ${endLabel}.`}</FooterHint>

      <h3 className="field-label">Aportes planeados</h3>
      {contributions.length > 0 && (
        <div className="roster-fit">
          <table className="roster roster-stack">
            <tbody>
              {contributions.map((row) => (
                <tr key={row.uuid} className={row.enabled ? undefined : 'dim'}>
                  <td className="roster-title">
                    {bucketName(data, row.bucket_id)}
                    <span className="row-sub">{SLOT_LABEL[row.income_slot]}</span>
                  </td>
                  <td className="num mono" data-label="Monto">{money(row.amount)}</td>
                  <td className="row-actions">
                    <span className="panel-verbs">
                      <button type="button" className="panel-verb" role="switch" aria-checked={row.enabled} onClick={() => void run(() => setContributionEnabled(row, !row.enabled))}>
                        {row.enabled ? 'Activo' : 'Apagado'}
                      </button>
                      {data.buckets.some((bucket) => bucket.uuid === row.bucket_id && bucket.rule_type === 'custom' && !bucket.archived) && (
                        <button type="button" className="panel-verb" onClick={() => setRuling(row.uuid)}>
                          Hacerlo regla
                        </button>
                      )}
                      <button type="button" className="panel-verb" onClick={() => void run(() => removePlannedContribution(row))}>
                        Quitar
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ruleRow && ruleBucket && (
        <>
          <FieldNote>
            {`${ruleBucket.name} apartará ${money(ruleRow.amount)} ${SLOT_LABEL[ruleRow.income_slot].toLowerCase()}. Hoy tu Disponible real sigue en ${money(moneySnapshot(data, new Date()).breakdown.total)}.`}
            {data.savingsRules.some((rule) => rule.bucket_id === ruleBucket.uuid && !rule.system_key && rule.action.type === 'fixed')
              ? ` Reemplaza la regla fija actual.`
              : ''}
          </FieldNote>
          <div className="verb-row">
            <button
              type="button"
              className="verb-button verb-primary"
              onClick={() => void run(() => makeContributionARule(ruleBucket, ruleRow, data.savingsRules)).then(() => setRuling(null))}
            >
              Confirmar
            </button>
            <button type="button" className="verb-button" onClick={() => setRuling(null)}>
              Cancelar
            </button>
          </div>
        </>
      )}
      {adding ? (
        <ContributionForm data={data} onDone={() => setAdding(false)} />
      ) : (
        data.buckets.some((b) => !b.archived) && (
          <button type="button" className="panel-verb" onClick={() => setAdding(true)}>
            + Aporte planeado
          </button>
        )
      )}
      {error && <FieldError>{error}</FieldError>}
    </Panel>
  )
}
