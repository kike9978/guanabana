import { useState, type FormEvent } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../../components/fields'
import { ACCOUNT_TYPE_LABEL, isLiquid, selectable } from '../../db/accounts'
import { createBucket, isSystemBucket, updateBucket } from '../../db/buckets'
import type { SavingsBucket } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { bucketBalance, derivesBalance, isHeldInLiquid, openingMoves } from '../../lib/buckets'
import { moneyInput, parseMoney } from '../../lib/parseAmount'
import { money, SHARE_OPTIONS, type ShareChoice } from './shared'

export function BucketForm({
  bucket,
  data,
  onDone,
  onCreated,
}: {
  bucket?: SavingsBucket
  data: MoneyData
  onDone: () => void
  onCreated?: (bucket: SavingsBucket) => void
}) {
  const [name, setName] = useState(bucket?.name ?? '')
  const [target, setTarget] = useState(bucket?.target == null ? '' : moneyInput(bucket.target))
  const [targetDate, setTargetDate] = useState(bucket?.target_date ?? '')
  const [accountId, setAccountId] = useState(bucket?.account_id ?? '')
  const [shareIncome, setShareIncome] = useState<ShareChoice>(bucket?.income_share?.income ?? 'none')
  const [shareAmount, setShareAmount] = useState(bucket?.income_share ? moneyInput(bucket.income_share.amount) : '')
  const [initial, setInitial] = useState(bucket?.initial_balance ? moneyInput(bucket.initial_balance) : '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const custom = !bucket || !isSystemBucket(bucket)
  const options = [
    { value: '', label: 'Banco o efectivo' },
    ...selectable(data.accounts, [bucket?.account_id])
      .filter((a) => !isLiquid(a))
      .map((a) => ({ value: a.uuid, label: `${a.name} · ${ACCOUNT_TYPE_LABEL[a.type]}` })),
  ]
  const balance = bucket ? bucketBalance(bucket, data.bucketMoves) : 0
  const minInitial = bucket && !accountId ? Math.max(0, -openingMoves(bucket.uuid, data.bucketMoves)) : 0
  const liquidNow = bucket ? isHeldInLiquid(bucket, data.accounts) : true
  const liquidAfter = isHeldInLiquid({ account_id: accountId || null }, data.accounts)
  const home = accountId ? data.accounts.find((a) => a.uuid === accountId) : undefined
  // The first apartado in a savings account replaces its typed balance with the sum of its apartados.
  const firstInAccount = home && accountId !== (bucket?.account_id ?? '') && home.current_balance !== 0 && !derivesBalance(home, data.buckets.filter((b) => b.uuid !== bucket?.uuid))
  const impact = liquidNow === liquidAfter ? 0 : liquidAfter ? -balance : balance

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    const value = target.trim() === '' ? null : parseMoney(target)
    if (!trimmed) return setError('Ponle un nombre al apartado.')
    const duplicate = data.buckets.some((b) => b.uuid !== bucket?.uuid && !b.archived && b.name.trim().toLowerCase() === trimmed.toLowerCase())
    if (duplicate) return setError('Ya tienes un apartado con ese nombre.')
    if (target.trim() !== '' && (value === null || value < 0)) return setError('Revisa la meta.')
    if (targetDate && !value) return setError('Para usar una fecha, escribe también la meta.')
    const initialValue = initial.trim() === '' ? 0 : parseMoney(initial)
    if (initialValue === null || initialValue < 0) return setError('Revisa el saldo inicial.')
    if (initialValue < minInitial) return setError(`Ya retiraste ${money(minInitial)} de lo que tenía al inicio. El saldo inicial no puede ser menor.`)
    const share = shareIncome === 'none' ? null : parseMoney(shareAmount)
    if (custom && shareIncome !== 'none' && (share === null || share <= 0)) return setError('Escribe cuánto apartar con cada ingreso.')
    const fields = {
      name: trimmed,
      target: value,
      target_date: targetDate || null,
      account_id: accountId || null,
      income_share: custom && shareIncome !== 'none' && share ? { income: shareIncome, amount: share } : null,
      initial_balance: initialValue || null,
    }
    setSaving(true)
    try {
      if (bucket) {
        await updateBucket(bucket, fields)
        onDone()
      } else {
        onCreated?.(await createBucket(data.buckets, fields))
      }
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <TextField label="Nombre" value={name} onChange={(v) => { setName(v); setError(null) }} placeholder="Ej. Auto, Regalos, Predial" autoFocus={!bucket} />
      <div className="field-row">
        <AmountField label="Meta (MXN, opcional)" value={target} onChange={(v) => { setTarget(v); setError(null) }} autoFocus={Boolean(bucket)} />
        <TextField label="Para cuándo (opcional)" type="date" value={targetDate} onChange={(v) => { setTargetDate(v); setError(null) }} mono />
      </div>
      <SelectField label="Dónde está el dinero" value={accountId} onChange={setAccountId} options={options} />
      <AmountField label="Saldo inicial (MXN, opcional)" value={initial} onChange={(v) => { setInitial(v); setError(null) }} />
      <FieldNote>
        {liquidAfter
          ? 'Lo que ya tenía este apartado al empezar a usar la app. No crea un movimiento, no cambia tu banco ni tu Disponible real.'
          : 'Lo que ya tenía este apartado al empezar a usar la app, dentro de esta cuenta. No crea un movimiento. El saldo de la cuenta es la suma de sus apartados.'}
      </FieldNote>
      {impact !== 0 && (
        <div className="readout">
          <span className="dim">Cambio en Disponible real</span>
          <span className="mono">{`${impact > 0 ? '+' : ''}${money(impact)}`}</span>
        </div>
      )}
      {firstInAccount && home && (
        <FieldNote>{`${home.name} tiene ${money(home.current_balance)} en Cuentas. Desde ahora su saldo será la suma de sus apartados: pon en el Saldo inicial lo que corresponde a este apartado.`}</FieldNote>
      )}
      {balance > 0 && accountId && accountId !== (bucket?.account_id ?? '') && (
        <FieldNote>{`Cambiar dónde está no transfiere dinero. Si estos ${money(balance)} ya están en esa cuenta, revisa su saldo en Cuentas.`}</FieldNote>
      )}
      <FieldNote>
        {options.length === 1
          ? 'En banco o efectivo, el apartado se descuenta de tu Disponible real. Si lo guardas en una cuenta de ahorro, agrégala en Cuentas.'
          : 'En banco o efectivo, el apartado se descuenta de tu Disponible real. En una cuenta de ahorro ya está fuera.'}
      </FieldNote>
      {custom && (
        <>
          <ChoiceField label="Con cada ingreso" value={shareIncome} onChange={(v) => { setShareIncome(v); setError(null) }} options={SHARE_OPTIONS} />
          {shareIncome !== 'none' && (
            <AmountField label="Monto sugerido por ingreso (MXN)" value={shareAmount} onChange={(v) => { setShareAmount(v); setError(null) }} />
          )}
          {shareIncome !== 'none' && (
            <FieldNote>Aparece en la regla de ese ingreso como sugerencia. Nada se aparta hasta que confirmas la regla.</FieldNote>
          )}
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={bucket ? 'Guardar' : 'Crear apartado'} saving={saving} onCancel={onDone} />
    </form>
  )
}
