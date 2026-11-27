import { useState, type FormEvent } from 'react'
import { AmountField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../../components/fields'
import { ACCOUNT_TYPE_LABEL, isLiquid, selectable } from '../../db/accounts'
import { assignUnassigned, depositToBucket, fijarSaldo, fijarSaldoInAccount, fundFromBucket, recognizeOpening, withdrawFromBucket } from '../../db/buckets'
import type { Account, SavingsBucket } from '../../db/types'
import { useMoneySnapshot, type MoneyData } from '../../db/useMoneyData'
import { bucketBalance, fijarGap, fijarInAccountSplit, isHeldInLiquid, openingBalance, reservedBalance, unassignedIn, withdrawSplit } from '../../lib/buckets'
import { pickValid } from '../../lib/forms'
import { roundMoney } from '../../lib/money'
import { moneyInput, parseMoney } from '../../lib/parseAmount'
import { Change } from './parts'
import { money } from './shared'

export function FijarInAccountForm({ bucket, home, data, onDone }: { bucket: SavingsBucket; home: Account; data: MoneyData; onDone: () => void }) {
  const balance = bucketBalance(bucket, data.bucketMoves)
  const unassigned = unassignedIn(home, data.buckets, data.bucketMoves)
  const [total, setTotal] = useState(moneyInput(balance))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const value = parseMoney(total)
  const gap = value === null ? 0 : roundMoney(value - balance)
  const { fromUnassigned, added } = fijarInAccountSplit(gap, unassigned)
  const unassignedAfter = roundMoney(unassigned - fromUnassigned - Math.min(0, gap))
  const available = useMoneySnapshot().breakdown.total

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (value === null || value < 0) return setError('Escribe cuánto hay hoy en este apartado.')
    setSaving(true)
    try {
      await fijarSaldoInAccount(bucket, home, gap, unassigned)
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <AmountField label="¿Cuánto hay hoy en este apartado? (MXN)" value={total} onChange={(v) => { setTotal(v); setError(null) }} invalid={error !== null} autoFocus />
      <div className="stat-list">
        <Change label={bucket.name} before={balance} after={value === null ? balance : value} />
        <Change label={home.name} before={home.current_balance} after={roundMoney(home.current_balance + added)} />
        <Change label={`Sin apartar en ${home.name}`} before={unassigned} after={unassignedAfter} />
        <Change label="Disponible real" before={available} after={available} total />
      </div>
      <FieldNote>
        {gap < 0
          ? `Los ${money(-gap)} que bajas se quedan en ${home.name}, sin apartar. Si ${home.name} tiene menos, actualiza su saldo en Cuentas.`
          : fromUnassigned > 0 && added > 0
            ? `Se toman ${money(fromUnassigned)} que ya estaban en ${home.name} sin apartar, y ${home.name} sube ${money(added)} con un ajuste. Tus otras cuentas y tu Disponible real no cambian.`
            : fromUnassigned > 0
              ? `Estos pesos ya estaban en ${home.name} sin apartar. ${home.name} no cambia, ni tu Disponible real.`
              : `${home.name} sube lo mismo que el apartado, con un ajuste. Tus otras cuentas y tu Disponible real no cambian.`}
      </FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Fijar saldo" saving={saving} onCancel={onDone} />
    </form>
  )
}

export function DepositForm({ bucket, home, data, onDone }: { bucket: SavingsBucket; home: Account; data: MoneyData; onDone: () => void }) {
  const [amount, setAmount] = useState('')
  const [fromId, setFromId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const unassigned = unassignedIn(home, data.buckets, data.bucketMoves)
  const options = [
    ...selectable(data.accounts)
      .filter((a) => a.uuid !== home.uuid)
      .map((a) => ({ value: a.uuid, label: `${a.name} · ${ACCOUNT_TYPE_LABEL[a.type]} · ${money(a.current_balance)}` })),
    { value: home.uuid, label: `Ya está en ${home.name} · ${money(Math.max(0, unassigned))} sin apartar` },
  ]
  const activeFrom = pickValid(fromId, options)
  const from = data.accounts.find((a) => a.uuid === activeFrom)
  const inPlace = from?.uuid === home.uuid
  const value = parseMoney(amount)
  const moved = value ?? 0
  const balance = bucketBalance(bucket, data.bucketMoves)
  const available = useMoneySnapshot().breakdown.total
  const leavesLiquid = Boolean(from && !inPlace && isLiquid(from))
  const shown = value === null ? 'Se transfiere el monto' : `Se transfieren ${money(value)}`

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!from) return setError('Elige de dónde sale el dinero.')
    if (value === null || value <= 0) return setError('Escribe un monto mayor a cero.')
    if (inPlace && value > unassigned) return setError(`En ${home.name} hay ${money(Math.max(0, unassigned))} sin apartar.`)
    setSaving(true)
    try {
      if (inPlace) await assignUnassigned(bucket, home, value)
      else await depositToBucket({ bucket, from, to: home, amount: value, reason: reason.trim() || `Desde ${from.name}` })
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <AmountField label="Depositar (MXN)" value={amount} onChange={(v) => { setAmount(v); setError(null) }} invalid={error !== null} autoFocus />
      {activeFrom && <SelectField label="Desde" value={activeFrom} onChange={(v) => { setFromId(v); setError(null) }} options={options} />}
      <div className="readout">
        <span className="dim">Hacia</span>
        <span>{home.name}</span>
      </div>
      {!inPlace && <TextField label="Nota" value={reason} onChange={setReason} placeholder="Opcional" />}
      <div className="stat-list">
        {from && !inPlace && <Change label={from.name} before={from.current_balance} after={roundMoney(from.current_balance - moved)} />}
        {!inPlace && <Change label={home.name} before={home.current_balance} after={roundMoney(home.current_balance + moved)} />}
        {inPlace && <Change label={`Sin apartar en ${home.name}`} before={unassigned} after={roundMoney(unassigned - moved)} />}
        <Change label={bucket.name} before={balance} after={roundMoney(balance + moved)} />
        <Change label="Disponible real" before={available} after={leavesLiquid ? roundMoney(available - moved) : available} total />
      </div>
      <FieldNote>
        {inPlace
          ? `No se mueve dinero entre cuentas. Estos pesos ya están en ${home.name}; solo quedan apartados para ${bucket.name}.`
          : `${shown} de ${from?.name ?? 'la cuenta'} a ${home.name}, para ${bucket.name}. ${leavesLiquid ? 'Tu Disponible real baja esa cantidad.' : 'Tu Disponible real no cambia.'}`}
      </FieldNote>
      {from && !inPlace && value !== null && value > from.current_balance && (
        <FieldNote>{`${from.name} tiene ${money(from.current_balance)}. Si su saldo no coincide, ajústalo en Cuentas.`}</FieldNote>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Depositar" saving={saving} onCancel={onDone} />
    </form>
  )
}

export function ReleaseForm({ bucket, home, data, onDone }: { bucket: SavingsBucket; home: Account; data: MoneyData; onDone: () => void }) {
  const [amount, setAmount] = useState('')
  const [toId, setToId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const options = [
    ...selectable(data.accounts)
      .filter((a) => a.uuid !== home.uuid && isLiquid(a))
      .map((a) => ({ value: a.uuid, label: `Traer a ${a.name} · ${money(a.current_balance)}` })),
    { value: home.uuid, label: `Se queda en ${home.name}, sin apartar` },
  ]
  const activeTo = pickValid(toId, options)
  const to = data.accounts.find((a) => a.uuid === activeTo)
  const stays = to?.uuid === home.uuid
  const value = parseMoney(amount)
  const moved = value ?? 0
  const balance = bucketBalance(bucket, data.bucketMoves)
  const reserved = reservedBalance(bucket, data.bucketMoves)
  const unassigned = unassignedIn(home, data.buckets, data.bucketMoves)
  const available = useMoneySnapshot().breakdown.total
  const shown = value === null ? 'Se transfiere el monto' : `Se transfieren ${money(value)}`

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!to) return setError('Elige a dónde va el dinero.')
    if (value === null || value <= 0) return setError('Escribe un monto mayor a cero.')
    if (value > balance) return setError(`El apartado tiene ${money(balance)}.`)
    if (!reason.trim()) return setError('Escribe para qué lo usas. Queda en el historial.')
    if (!stays && value > home.current_balance) return setError(`En ${home.name} hay ${money(home.current_balance)}. Si no coincide, actualiza su saldo en Cuentas.`)
    setSaving(true)
    try {
      if (stays) await withdrawFromBucket(bucket, { ...withdrawSplit(reserved, value), reason: reason.trim() })
      else await fundFromBucket({ bucket, from: home, to, amount: value, reason: reason.trim() })
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <AmountField label="Retirar (MXN)" value={amount} onChange={(v) => { setAmount(v); setError(null) }} invalid={error !== null} autoFocus />
      {activeTo && <SelectField label="A dónde va" value={activeTo} onChange={(v) => { setToId(v); setError(null) }} options={options} />}
      <TextField label="Motivo" value={reason} onChange={setReason} placeholder="Ej. Vuelo a Oaxaca" />
      <div className="stat-list">
        <Change label={bucket.name} before={balance} after={roundMoney(balance - moved)} />
        {stays && <Change label={`Sin apartar en ${home.name}`} before={unassigned} after={roundMoney(unassigned + moved)} />}
        {to && !stays && <Change label={home.name} before={home.current_balance} after={roundMoney(home.current_balance - moved)} />}
        {to && !stays && <Change label={to.name} before={to.current_balance} after={roundMoney(to.current_balance + moved)} />}
        <Change label="Disponible real" before={available} after={stays ? available : roundMoney(available + moved)} total />
      </div>
      <FieldNote>
        {stays
          ? `El dinero sigue en ${home.name}, sin apartar. Tu Disponible real no cambia.`
          : `${shown} de ${home.name} a ${to?.name ?? 'la cuenta'}. Tu Disponible real sube esa cantidad.`}
      </FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Retirar" saving={saving} onCancel={onDone} />
    </form>
  )
}

export function FijarForm({ bucket, data, onDone }: { bucket: SavingsBucket; data: MoneyData; onDone: () => void }) {
  const balance = bucketBalance(bucket, data.bucketMoves)
  const reserved = reservedBalance(bucket, data.bucketMoves)
  const [total, setTotal] = useState(moneyInput(balance))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const value = parseMoney(total)
  const gap = value === null ? null : fijarGap(balance, reserved, value)
  const available = useMoneySnapshot().breakdown.total

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (value === null || value < 0) return setError('Escribe el saldo del apartado.')
    if (!gap || 'error' in gap) return setError(`Ya hay ${money(reserved)} reservados desde tus cuentas. Para bajar de eso, usa Retirar.`)
    setSaving(true)
    try {
      await fijarSaldo(bucket, gap.gap)
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <AmountField label="Saldo del apartado (MXN)" value={total} onChange={(v) => { setTotal(v); setError(null) }} invalid={error !== null} autoFocus />
      <div className="stat-list">
        <div className="readout">
          <span className="dim">Apartado ahora</span>
          <span className="mono">{money(balance)}</span>
        </div>
        <div className="readout">
          <span className="dim">Saldo que fijas</span>
          <span className="mono">{value === null ? '—' : money(value)}</span>
        </div>
        <div className="readout">
          <span className="dim">Disponible real</span>
          <span className="mono">{money(available)}</span>
        </div>
      </div>
      <FieldNote>Este dinero no está en tus cuentas. No cambia tu banco ni tu Disponible real.</FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Fijar saldo" saving={saving} onCancel={onDone} />
    </form>
  )
}

export function RecognizeForm({ bucket, data, onDone }: { bucket: SavingsBucket; data: MoneyData; onDone: () => void }) {
  const opening = openingBalance(bucket.uuid, data.bucketMoves)
  const liquid = isHeldInLiquid(bucket, data.accounts)
  const available = useMoneySnapshot().breakdown.total
  const after = liquid ? roundMoney(available - opening) : available
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try {
      await recognizeOpening(bucket, opening)
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="stat-list">
        <div className="readout">
          <span className="dim">Disponible real ahora</span>
          <span className="mono">{money(available)}</span>
        </div>
        <div className="dossier-total">
          <span>Disponible real después</span>
          <span className={`mono${after < 0 ? ' text-heat' : ''}`}>{money(after)}</span>
        </div>
      </div>
      <FieldNote>
        {liquid
          ? `${money(opening)} pasan a estar reservados desde tus cuentas, así que tu Disponible real baja. Tu banco no cambia.`
          : `${money(opening)} pasan a la reserva de este apartado. Está en una cuenta de ahorro, así que tu Disponible real no cambia.`}
      </FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Ya está en mi banco" saving={saving} onCancel={onDone} />
    </form>
  )
}
