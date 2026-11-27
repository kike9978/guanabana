import { useState, type FormEvent } from 'react'
import { AmountField, FieldError, FieldNote, FormActions, TextField } from '../../components/fields'
import { moveToBucket, withdrawFromBucket } from '../../db/buckets'
import type { SavingsBucket } from '../../db/types'
import { useMoneySnapshot, type MoneyData } from '../../db/useMoneyData'
import { bucketBalance, isHeldInLiquid, reservedBalance, withdrawSplit } from '../../lib/buckets'
import { roundMoney } from '../../lib/money'
import { parseAmount } from '../../lib/parseAmount'
import { money } from './shared'

export function MoveForm({ bucket, data, direction, onDone }: { bucket: SavingsBucket; data: MoneyData; direction: 1 | -1; onDone: () => void }) {
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const balance = bucketBalance(bucket, data.bucketMoves)
  const reserved = reservedBalance(bucket, data.bucketMoves)
  const liquid = isHeldInLiquid(bucket, data.accounts)
  const available = useMoneySnapshot().breakdown.total
  const value = parseAmount(amount)
  const adding = direction === 1
  const split = !adding && value !== null ? withdrawSplit(reserved, value) : null
  const released = split && liquid ? split.fromReserved : 0
  const after = value === null ? available : adding && liquid ? roundMoney(available - value) : roundMoney(available + released)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (value === null || value <= 0) return setError('Escribe un monto mayor a cero.')
    if (!adding && value > balance) return setError(`El apartado tiene ${money(balance)}.`)
    if (!adding && !reason.trim()) return setError('Escribe para qué lo usas. Queda en el historial.')
    setSaving(true)
    try {
      if (adding) await moveToBucket(bucket, { amount: value, reason: reason.trim() || 'Apartado manual' })
      else if (split) await withdrawFromBucket(bucket, { ...split, reason: reason.trim() })
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <AmountField label={adding ? 'Apartar (MXN)' : 'Retirar (MXN)'} value={amount} onChange={(v) => { setAmount(v); setError(null) }} invalid={error !== null} autoFocus />
      <TextField label={adding ? 'Nota' : 'Motivo'} value={reason} onChange={setReason} placeholder={adding ? 'Opcional' : 'Ej. Reparación del auto'} />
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
        {!liquid
          ? 'Este apartado está en una cuenta de ahorro, así que no cambia tu Disponible real.'
          : adding
            ? 'Apartar no mueve dinero de tu banco. Lo reserva para este fin. Si guardas este dinero en otra cuenta, cámbialo en Editar → Dónde está.'
            : split && split.fromOpening > 0 && split.fromReserved === 0
              ? 'Este dinero no está en tus cuentas. Retirarlo no cambia tu Disponible real.'
              : split && split.fromOpening > 0
                ? `${money(split.fromReserved)} sale de lo reservado y libera Disponible real. ${money(split.fromOpening)} no estaba en tus cuentas y no lo cambia.`
                : 'Retirar libera el dinero para gastarlo. Tu banco no cambia.'}
      </FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={adding ? 'Apartar' : 'Retirar'} saving={saving} onCancel={onDone} />
    </form>
  )
}
