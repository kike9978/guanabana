import { useState, type FormEvent } from 'react'
import { AmountField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../components/fields'
import { FooterHint, Panel } from '../components/hud'
import { StageHeader } from '../components/StageHeader'
import { saveFxTrip, setFxTripArchived } from '../db/fxTrips'
import type { CurrencyCode, FxTrip } from '../db/types'
import { useMoneyData } from '../db/useMoneyData'
import { formatDate, formatMoney } from '../lib/format'
import { TRIP_CURRENCIES, TRIP_CURRENCY_LABEL } from '../lib/fx'
import { isoToDate, todayIso } from '../lib/dates'
import { moneyInput, parseMoney } from '../lib/parseAmount'
import { toPesos } from '../lib/money'

type TripCurrency = Exclude<CurrencyCode, 'MXN'>

const currencyOptions = TRIP_CURRENCIES.map((value) => ({ value, label: `${value} · ${TRIP_CURRENCY_LABEL[value]}` }))

function TripForm({ trip, onDone }: { trip?: FxTrip; onDone: () => void }) {
  const [name, setName] = useState(trip?.name ?? '')
  const [currency, setCurrency] = useState<TripCurrency>(trip?.currency ?? 'USD')
  const [rate, setRate] = useState(trip ? moneyInput(trip.rate_to_mxn) : '')
  const [start, setStart] = useState(trip?.start_date ?? todayIso())
  const [end, setEnd] = useState(trip?.end_date ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const rateValue = parseMoney(rate)
    if (!name.trim()) return setError('Pon un nombre al viaje.')
    if (rateValue === null || rateValue <= 0) return setError('Escribe el tipo de cambio (MXN por 1 unidad).')
    if (end && end < start) return setError('La fecha de fin no puede ser antes del inicio.')
    setSaving(true)
    try {
      await saveFxTrip(trip, {
        name: name.trim(),
        currency,
        rate_to_mxn: rateValue,
        start_date: start,
        end_date: end || null,
        archived: trip?.archived ?? false,
      })
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <TextField label="Nombre" value={name} onChange={setName} placeholder="Ciudad o país" autoFocus />
      <SelectField label="Moneda" value={currency} onChange={(value) => setCurrency(value as TripCurrency)} options={currencyOptions} />
      <AmountField
        label={`Tipo de cambio (MXN por 1 ${currency})`}
        value={rate}
        onChange={(v) => {
          setRate(v)
          setError(null)
        }}
        invalid={error !== null}
      />
      <FieldNote>Se usa para convertir efectivo y gastos con tarjeta en esa moneda a tu Disponible real. Puedes editarlo después.</FieldNote>
      <div className="field-row">
        <TextField label="Desde" type="date" value={start} onChange={setStart} mono />
        <TextField label="Hasta (opcional)" type="date" value={end} onChange={setEnd} mono />
      </div>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={trip ? 'Guardar cambios' : 'Guardar viaje'} saving={saving} onCancel={onDone} />
    </form>
  )
}

export function Viajes() {
  const data = useMoneyData()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!data.loaded) return null

  const active = data.fxTrips.filter((t) => !t.archived)
  const archived = data.fxTrips.filter((t) => t.archived)
  const today = todayIso()
  const openTrip = active.find((t) => t.start_date <= today && (t.end_date == null || t.end_date >= today))

  async function archive(trip: FxTrip, next: boolean) {
    try {
      await setFxTripArchived(trip, next)
      setEditing(null)
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
    }
  }

  return (
    <div className="stage-grid stage-grid--single">
      <div className="stage-main stage-narrow">
        <StageHeader title="Viajes" />
        <Panel
          title="Viajes activos"
          aside={
            !adding && (
              <button type="button" className="panel-verb" onClick={() => { setAdding(true); setEditing(null) }}>
                + Nuevo viaje
              </button>
            )
          }
        >
          {adding && <TripForm onDone={() => setAdding(false)} />}
          {active.length === 0 && !adding ? (
            <FooterHint>Cuando viajes, define fechas y un tipo de cambio. Los gastos en esa moneda se estiman en MXN.</FooterHint>
          ) : (
            <div className="roster-fit">
              <table className="roster roster-stack">
                <tbody>
                  {active.map((trip) => {
                    const covering = trip.start_date <= today && (trip.end_date == null || trip.end_date >= today)
                    return (
                      <tr key={trip.uuid}>
                        <td className="roster-title">
                          {trip.name}
                          <span className="row-sub">
                            {[
                              trip.currency,
                              covering ? 'activo hoy' : trip.start_date > today ? 'próximo' : 'pasado',
                              `${formatDate(isoToDate(trip.start_date))}${trip.end_date ? ` – ${formatDate(isoToDate(trip.end_date))}` : ' – …'}`,
                            ].join(' · ')}
                          </span>
                        </td>
                        <td className="num mono" data-label="Tipo de cambio">
                          {formatMoney(trip.rate_to_mxn, 'MXN')} / 1 {trip.currency}
                        </td>
                        <td className="row-actions">
                          <span className="panel-verbs">
                            <button
                              type="button"
                              className="panel-verb"
                              onClick={() => {
                                setEditing(trip.uuid === editing ? null : trip.uuid)
                                setAdding(false)
                              }}
                            >
                              Editar
                            </button>
                            <button type="button" className="panel-verb" onClick={() => void archive(trip, true)}>
                              Archivar
                            </button>
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {editing && active.some((t) => t.uuid === editing) && (
            <TripForm key={editing} trip={active.find((t) => t.uuid === editing)} onDone={() => setEditing(null)} />
          )}
          {openTrip && (
            <FieldNote>
              Hoy aplica {openTrip.name}: 1 {openTrip.currency} ≈ {toPesos(openTrip.rate_to_mxn).toFixed(2)} MXN.
            </FieldNote>
          )}
        </Panel>
        {archived.length > 0 && (
          <Panel title="Archivados">
            <div className="roster-fit">
              <table className="roster roster-stack">
                <tbody>
                  {archived.map((trip) => (
                    <tr key={trip.uuid} className="dim">
                      <td className="roster-title">
                        {trip.name}
                        <span className="row-sub">{trip.currency}</span>
                      </td>
                      <td className="row-actions">
                        <button type="button" className="panel-verb" onClick={() => void archive(trip, false)}>
                          Restaurar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
        {error && <FieldError>{error}</FieldError>}
        <FooterHint>
          El tipo de cambio es un estimado para tu Disponible real. La deuda de tarjeta sigue en MXN; al conciliar el estado de cuenta ajustas el monto real.
        </FooterHint>
      </div>
    </div>
  )
}
