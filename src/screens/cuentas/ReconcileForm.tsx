import { useState, type FormEvent } from 'react'
import { AmountField, FieldError, FieldNote, FormActions } from '../../components/fields'
import { isLiquid, reconcileBalance } from '../../db/accounts'
import { updateSavingsBalance } from '../../db/buckets'
import type { Account, CreditCard } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { bucketsInAccount, proportionalSplit, unassignedIn } from '../../lib/buckets'
import { roundMoney } from '../../lib/money'
import { parseMoney, moneyInput } from '../../lib/parseAmount'
import { msiPendingByCard } from '../../lib/msi'
import { formatMoney } from '../../lib/format'
import { money, realAvailableWith, type Selection } from './shared'

export function ReconcileForm({
  data,
  target,
  onDone,
  onSaved,
}: {
  data: MoneyData
  target: Selection
  onDone: () => void
  onSaved?: () => Promise<void>
}) {
  const record = target.kind === 'account' ? data.accounts.find((a) => a.uuid === target.uuid) : data.cards.find((c) => c.uuid === target.uuid)
  const [actual, setActual] = useState('')
  const [lines, setLines] = useState<Record<string, string> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  if (!record) return null

  const value = parseMoney(actual)
  const gap = value === null ? null : roundMoney(value - record.current_balance)
  const impact = value === null ? 0 : roundMoney(realAvailableWith(data, record, value) - realAvailableWith(data, record, record.current_balance))
  const isCard = target.kind === 'card'
  const cardMsi = isCard ? (msiPendingByCard(data.transactions, [record as CreditCard], new Date())[record.uuid] ?? 0) : 0
  const savingsAccount = !isCard && !isLiquid(record as Account) ? (record as Account) : null
  const held = savingsAccount ? bucketsInAccount(savingsAccount.uuid, data.buckets, data.bucketMoves) : []
  const splitting = held.length > 0 && gap !== null && gap !== 0
  const suggested = splitting ? proportionalSplit(gap, held.map((row) => ({ id: row.bucket.uuid, weight: row.balance }))) : {}
  const lineText = (id: string) => (lines ? (lines[id] ?? '') : moneyInput(suggested[id] ?? 0))
  const lineValue = (id: string) => (lines ? parseMoney(lines[id] || '0') : (suggested[id] ?? 0))
  const assigned = roundMoney(held.reduce((sum, row) => sum + (lineValue(row.bucket.uuid) ?? 0), 0))
  const leftover = gap === null ? 0 : roundMoney(gap - assigned)
  const unassigned = savingsAccount ? unassignedIn(savingsAccount, data.buckets, data.bucketMoves) : 0
  const unassignedAfter = roundMoney(unassigned + leftover)

  function editLine(id: string, text: string) {
    const current = Object.fromEntries(held.map((row) => [row.bucket.uuid, lineText(row.bucket.uuid)]))
    setLines({ ...current, [id]: text })
    setError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (value === null || !record) return setError('Escribe el saldo que ves en tu banco o en tu cartera.')
    if (splitting) {
      if (held.some((row) => lineValue(row.bucket.uuid) === null)) return setError('Revisa el monto de cada apartado.')
      const below = held.find((row) => row.balance + (lineValue(row.bucket.uuid) ?? 0) < 0)
      if (below) return setError(`${below.bucket.name} tiene ${money(below.balance)}. No puede quedar abajo de cero.`)
      if (unassignedAfter < 0 && unassignedAfter < unassigned) return setError(`Tus apartados sumarían más que el saldo de ${record.name}.`)
    }
    setSaving(true)
    try {
      if (splitting && savingsAccount) {
        await updateSavingsBalance(
          savingsAccount,
          value,
          held.map((row) => ({ bucket: row.bucket, amount: lineValue(row.bucket.uuid) ?? 0 })),
        )
      } else if (gap !== 0) {
        await reconcileBalance(target.kind === 'account' ? { account: record as Account } : { card: record as CreditCard }, value)
      }
      await onSaved?.()
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <AmountField
        label={
          isCard
            ? '¿Cuánto debes de verdad? (MXN)'
            : savingsAccount
              ? `¿Cuánto hay hoy en ${record.name}? (MXN)`
              : `¿Cuánto hay de verdad? (${'currency' in record ? record.currency : 'MXN'})`
        }
        value={actual}
        onChange={(v) => { setActual(v); setLines(null); setError(null) }}
        invalid={error !== null}
        autoFocus
      />
      <div className="stat-list">
        <div className="readout">
          <span className="dim">Calculado</span>
          <span className="mono">
            {'currency' in record ? formatMoney(record.current_balance, record.currency) : money(record.current_balance)}
          </span>
        </div>
        <div className="readout">
          <span className="dim">Real</span>
          <span className="mono">
            {value === null
              ? '—'
              : 'currency' in record
                ? formatMoney(value, record.currency)
                : money(value)}
          </span>
        </div>
        <div className="dossier-total">
          <span>{savingsAccount && gap ? (gap > 0 ? 'Rendimientos' : 'Ajuste') : 'Diferencia'}</span>
          <span className={`mono${gap ? ' text-amber' : ''}`}>
            {gap === null
              ? '—'
              : `${gap > 0 && savingsAccount ? '+' : ''}${
                  'currency' in record ? formatMoney(gap, record.currency) : money(gap)
                }`}
          </span>
        </div>
        {gap !== null && gap !== 0 && (
          <div className="readout">
            <span className="dim">Cambio en Disponible real</span>
            <span className="mono">{impact === 0 ? 'Sin cambio' : `${impact > 0 ? '+' : ''}${money(impact)}`}</span>
          </div>
        )}
      </div>
      {splitting && (
        <>
          {held.map((row) => (
            <AmountField
              key={row.bucket.uuid}
              label={`${row.bucket.name} · tiene ${money(row.balance)} (MXN)`}
              value={lineText(row.bucket.uuid)}
              onChange={(v) => editLine(row.bucket.uuid, v)}
            />
          ))}
          <div className="stat-list">
            <div className="readout">
              <span className="dim">Sin apartar</span>
              <span className="mono">{`${leftover > 0 ? '+' : ''}${money(leftover)}`}</span>
            </div>
            <div className="readout">
              <span className="dim">{`Sin apartar en ${record.name} después`}</span>
              <span className={`mono${unassignedAfter < 0 ? ' text-amber' : ''}`}>{money(unassignedAfter)}</span>
            </div>
          </div>
          <div className="verb-row">
            <button type="button" className="verb-button" onClick={() => setLines(null)}>
              Repartir por saldo
            </button>
            <button type="button" className="verb-button" onClick={() => setLines(Object.fromEntries(held.map((row) => [row.bucket.uuid, '0'])))}>
              Todo a Sin apartar
            </button>
          </div>
        </>
      )}
      {isCard && cardMsi > 0 && (
        <FieldNote>Escribe la deuda total, con los {money(cardMsi)} a meses que aún no llegan a tu estado de cuenta.</FieldNote>
      )}
      <FieldNote>
        {gap === 0
          ? 'Todo cuadra. No hace falta ajustar.'
          : splitting
            ? 'La diferencia se reparte en tus apartados. Lo que no asignes queda sin apartar. Se registra como un ajuste que puedes eliminar después.'
            : 'La diferencia se registra como un ajuste en Movimientos. Puedes eliminarlo después.'}
      </FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={gap === 0 ? 'Listo' : 'Registrar ajuste'} saving={saving} onCancel={onDone} />
    </form>
  )
}
