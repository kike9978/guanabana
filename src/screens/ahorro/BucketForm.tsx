import { useState, type FormEvent } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../../components/fields'
import { ACCOUNT_TYPE_LABEL, isLiquid, selectable } from '../../db/accounts'
import { createBucket, isSystemBucket, updateBucket } from '../../db/buckets'
import { createSavingsRule, deleteSavingsRule, putSavingsRule } from '../../db/savingsRules'
import type { PercentBase, RuleAction, RuleTrigger, SavingsBucket, SavingsRule } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { bucketBalance, derivesBalance, isHeldInLiquid, openingMoves } from '../../lib/buckets'
import { moneyInput, parseAmount, parseMoney } from '../../lib/parseAmount'
import { actionAllowedOnTrigger, rulesForBucket } from '../../lib/savingsRules'
import {
  ACTION_OPTIONS,
  BASE_OPTIONS,
  CALENDAR_ACTION_OPTIONS,
  money,
  TRIGGER_OPTIONS,
  type ActionChoice,
  type TriggerChoice,
} from './shared'

function triggerChoice(rule: SavingsRule | undefined): TriggerChoice {
  if (!rule) return 'none'
  if (rule.trigger.type === 'main_income') return rule.trigger.slot
  return rule.trigger.when === 'month_end' ? 'month_end' : 'month_day'
}

function actionChoice(rule: SavingsRule | undefined): ActionChoice {
  return rule?.action.type ?? 'remainder'
}

function buildTrigger(choice: TriggerChoice, monthDay: string): RuleTrigger | null {
  if (choice === 'none') return null
  if (choice === 'month_end') return { type: 'calendar', when: 'month_end' }
  if (choice === 'month_day') {
    const day = Number(monthDay)
    if (!Number.isFinite(day) || day < 1 || day > 31) return null
    return { type: 'calendar', when: { day: Math.floor(day) } }
  }
  return { type: 'main_income', slot: choice }
}

function buildAction(
  choice: ActionChoice,
  pctText: string,
  base: PercentBase,
  amountText: string,
): { action: RuleAction } | { error: string } {
  if (choice === 'none' || choice === 'remainder') return { action: { type: 'remainder' } }
  if (choice === 'real_available') return { action: { type: 'real_available' } }
  if (choice === 'percent') {
    const pct = parseAmount(pctText || '0')
    if (pct === null || pct < 0 || pct > 100) return { error: 'El porcentaje va de 0 a 100.' }
    return { action: { type: 'percent', pct: pct / 100, base } }
  }
  const amount = parseMoney(amountText || '0')
  if (amount === null || amount < 0) return { error: 'Revisa el monto.' }
  if (choice === 'fixed_capped') return { action: { type: 'fixed_capped', amount, cap: 'income_after_prior' } }
  return { action: { type: 'fixed', amount } }
}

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
  const existing = bucket ? rulesForBucket(data.savingsRules, bucket.uuid)[0] : undefined
  const [name, setName] = useState(bucket?.name ?? '')
  const [target, setTarget] = useState(bucket?.target == null ? '' : moneyInput(bucket.target))
  const [targetDate, setTargetDate] = useState(bucket?.target_date ?? '')
  const [accountId, setAccountId] = useState(bucket?.account_id ?? '')
  const [initial, setInitial] = useState(bucket?.initial_balance ? moneyInput(bucket.initial_balance) : '')
  const [trigger, setTrigger] = useState<TriggerChoice>(triggerChoice(existing))
  const [monthDay, setMonthDay] = useState(
    existing?.trigger.type === 'calendar' && existing.trigger.when !== 'month_end' ? String(existing.trigger.when.day) : '1',
  )
  const [action, setAction] = useState<ActionChoice>(existing ? actionChoice(existing) : 'none')
  const [ruleEnabled, setRuleEnabled] = useState(existing?.enabled ?? true)
  const [pct, setPct] = useState(
    existing?.action.type === 'percent' ? String(Math.round(existing.action.pct * 1000) / 10) : '20',
  )
  const [base, setBase] = useState<PercentBase>(existing?.action.type === 'percent' ? existing.action.base : 'cycle_total')
  const [fixedAmount, setFixedAmount] = useState(
    existing?.action.type === 'fixed' || existing?.action.type === 'fixed_capped' ? moneyInput(existing.action.amount) : '',
  )
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const custom = !bucket || !isSystemBucket(bucket)
  const calendar = trigger === 'month_end' || trigger === 'month_day'
  const actionOptions = calendar ? CALENDAR_ACTION_OPTIONS : ACTION_OPTIONS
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
  const firstInAccount =
    home && accountId !== (bucket?.account_id ?? '') && home.current_balance !== 0 && !derivesBalance(home, data.buckets.filter((b) => b.uuid !== bucket?.uuid))
  const impact = liquidNow === liquidAfter ? 0 : liquidAfter ? -balance : balance

  function onTriggerChange(next: string) {
    const value = next as TriggerChoice
    setTrigger(value)
    setError(null)
    if (value === 'none') setAction('none')
    else if (value === 'month_end' || value === 'month_day') {
      if (action !== 'fixed' && action !== 'real_available') setAction('real_available')
    } else if (action === 'none') {
      setAction(custom ? 'fixed' : 'remainder')
    }
  }

  async function saveRule(targetBucket: SavingsBucket) {
    const builtTrigger = buildTrigger(trigger, monthDay)
    if (!builtTrigger || action === 'none') {
      if (existing) await deleteSavingsRule(existing)
      return
    }
    if (trigger === 'month_day') {
      const day = Number(monthDay)
      if (!Number.isFinite(day) || day < 1 || day > 31) throw new Error('day')
    }
    const built = buildAction(action, pct, base, fixedAmount)
    if ('error' in built) throw new Error(built.error)
    if (!actionAllowedOnTrigger(built.action, builtTrigger)) throw new Error('pair')
    const fields = {
      name: targetBucket.name,
      enabled: ruleEnabled,
      sort_order: existing?.sort_order ?? (custom ? 10 + (targetBucket.sort_order ?? 0) : existing?.sort_order ?? 0),
      bucket_id: targetBucket.uuid,
      system_key: existing?.system_key ?? (targetBucket.rule_type === 'custom' ? null : targetBucket.rule_type),
      trigger: builtTrigger,
      action: built.action,
    }
    if (existing) await putSavingsRule({ ...existing, ...fields })
    else await createSavingsRule(fields)
  }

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
    if (trigger !== 'none') {
      if (action === 'none') return setError('Elige una acción para la regla.')
      const builtTrigger = buildTrigger(trigger, monthDay)
      if (!builtTrigger) return setError('Revisa el día del mes (1 a 31).')
      const built = buildAction(action, pct, base, fixedAmount)
      if ('error' in built) return setError(built.error)
      if (!actionAllowedOnTrigger(built.action, builtTrigger)) {
        return setError('Esa acción solo aplica con un ingreso, no con una fecha.')
      }
    }
    const fields = {
      name: trimmed,
      target: value,
      target_date: targetDate || null,
      account_id: accountId || null,
      income_share: null,
      initial_balance: initialValue || null,
    }
    setSaving(true)
    try {
      if (bucket) {
        await updateBucket(bucket, fields)
        await saveRule({ ...bucket, ...fields })
        onDone()
      } else {
        const created = await createBucket(data.buckets, fields)
        await saveRule(created)
        onCreated?.(created)
      }
    } catch (cause) {
      setError(cause instanceof Error && cause.message === 'day' ? 'Revisa el día del mes (1 a 31).' : 'No se pudo guardar. Intenta de nuevo.')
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

      <p className="field-label">Regla de ahorro</p>
      <ChoiceField label="Disparo" value={trigger} onChange={onTriggerChange} options={TRIGGER_OPTIONS} />
      {trigger === 'month_day' && (
        <TextField label="Día del mes" value={monthDay} onChange={(v) => { setMonthDay(v); setError(null) }} inputMode="numeric" mono placeholder="1" />
      )}
      {trigger !== 'none' && (
        <>
          <ChoiceField
            label="Estado"
            value={ruleEnabled ? 'on' : 'off'}
            onChange={(v) => { setRuleEnabled(v === 'on'); setError(null) }}
            options={[
              { value: 'on', label: 'Activa' },
              { value: 'off', label: 'Apagada' },
            ]}
          />
          <ChoiceField label="Acción" value={action} onChange={(v) => { setAction(v as ActionChoice); setError(null) }} options={actionOptions} />
          {action === 'percent' && (
            <div className="field-row">
              <TextField label="Porcentaje" value={pct} onChange={(v) => { setPct(v); setError(null) }} inputMode="decimal" placeholder="20" mono />
              <ChoiceField label="Base del %" value={base} onChange={(v) => { setBase(v as PercentBase); setError(null) }} options={BASE_OPTIONS} />
            </div>
          )}
          {(action === 'fixed' || action === 'fixed_capped') && (
            <AmountField label="Monto (MXN)" value={fixedAmount} onChange={(v) => { setFixedAmount(v); setError(null) }} />
          )}
          {action === 'remainder' && <FieldNote>Con el 1º ingreso, sugiere el sobrante del ciclo anterior. Nada se aparta hasta que confirmas.</FieldNote>}
          {action === 'percent' && (
            <FieldNote>
              {base === 'cycle_total'
                ? 'Con el 2º ingreso, el % usa 1º + 2º. Nada se aparta hasta que confirmas.'
                : 'El % usa solo el ingreso de la regla. Nada se aparta hasta que confirmas.'}
            </FieldNote>
          )}
          {action === 'fixed' && <FieldNote>Monto sugerido al dispararse la regla. Nada se aparta hasta que confirmas.</FieldNote>}
          {action === 'fixed_capped' && (
            <FieldNote>Tope sugerido en la regla de ingreso, después de las líneas anteriores y sin pasar de ese ingreso.</FieldNote>
          )}
          {action === 'real_available' && (
            <FieldNote>Sugiere tu Disponible real del momento (si es positivo). Nada se aparta hasta que confirmas en Inicio o al aplicar la regla.</FieldNote>
          )}
        </>
      )}

      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={bucket ? 'Guardar' : 'Crear apartado'} saving={saving} onCancel={onDone} />
    </form>
  )
}
