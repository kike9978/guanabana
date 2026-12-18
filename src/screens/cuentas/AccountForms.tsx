import { useState, type FormEvent } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../../components/fields'
import { ACCOUNT_TYPE_LABEL, createAccount, createCard, findOpeningAccount, isLiquid, updateAccount, updateCard } from '../../db/accounts'
import type { Account, CreditCard, CurrencyCode, PaymentStrategy } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { formatDate } from '../../lib/format'
import { dateToIso } from '../../lib/dates'
import { isMxn, TRIP_CURRENCIES, TRIP_CURRENCY_LABEL } from '../../lib/fx'
import { moneyInput, parseDay, parseMoney } from '../../lib/parseAmount'
import { moneySnapshot } from '../../lib/snapshot'
import { lastCut, statementOpenForPayment } from '../../lib/statement'
import { ACCOUNT_TYPES, money, type NewAccountType, STRATEGIES } from './shared'

const currencyOptions: { value: CurrencyCode; label: string }[] = [
  { value: 'MXN', label: 'MXN · Peso mexicano' },
  ...TRIP_CURRENCIES.map((value) => ({ value, label: `${value} · ${TRIP_CURRENCY_LABEL[value]}` })),
]

export function AccountForm({ account, data, onDone }: { account?: Account; data?: MoneyData; onDone: () => void }) {
  const [type, setType] = useState<NewAccountType>(account && account.type !== 'unassigned' ? account.type : 'checking')
  const [name, setName] = useState(account?.name ?? '')
  const [currency, setCurrency] = useState<CurrencyCode>(account?.currency ?? 'MXN')
  const [balance, setBalance] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [source, setSource] = useState<'opening' | 'new' | null>(null)
  const opening = !account && data ? findOpeningAccount(data.accounts) : undefined
  const openingBalance = opening && opening.current_balance > 0 ? opening.current_balance : 0
  const foreign = type === 'cash' && !isMxn(currency)
  // Saldo sin origen is money already counted: a new bank or cash account takes from it by default.
  const activeSource = openingBalance > 0 && !foreign ? (source ?? (isLiquid({ type, currency: 'MXN' }) ? 'opening' : 'new')) : 'new'
  const typeOptions = account?.type === 'unassigned' ? [] : ACCOUNT_TYPES
  const typeChanged = Boolean(account && account.type !== 'unassigned' && type !== account.type)
  const availability = account && data && typeChanged
    ? (() => {
        const now = new Date()
        const shifted = { ...data, accounts: data.accounts.map((row) => (row.uuid === account.uuid ? { ...row, type } : row)) }
        return { before: moneySnapshot(data, now).breakdown.total, after: moneySnapshot(shifted, now).breakdown.total }
      })()
    : null

  function chooseType(next: NewAccountType) {
    setType(next)
    if (next !== 'cash') setCurrency('MXN')
    setError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const value = parseMoney(balance || '0')
    if (value === null) return setError('Escribe un saldo como 8500 o 8,500.50.')
    if (!account && activeSource === 'opening' && value > openingBalance) {
      return setError(`Tu saldo sin origen tiene ${money(openingBalance)}. Pon ese monto o menos, o elige que es dinero aparte.`)
    }
    setSaving(true)
    try {
      const finalName = name.trim() || (foreign ? `Efectivo ${currency}` : ACCOUNT_TYPE_LABEL[type])
      if (account) await updateAccount(account, { name: finalName, type })
      else {
        await createAccount({
          name: finalName,
          type,
          balance: value,
          currency: type === 'cash' ? currency : 'MXN',
          fromOpening: activeSource === 'opening' ? opening : undefined,
        })
      }
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {typeOptions.length > 0 && <ChoiceField label="Tipo" value={type} onChange={chooseType} options={typeOptions} />}
      <TextField label="Nombre" value={name} onChange={setName} placeholder={ACCOUNT_TYPE_LABEL[type]} autoFocus />
      {!account && type === 'cash' && (
        <SelectField
          label="Moneda"
          value={currency}
          onChange={(value) => setCurrency(value as CurrencyCode)}
          options={currencyOptions}
        />
      )}
      {account && !isMxn(account.currency) && (
        <FieldNote>{`Esta cuenta guarda ${account.currency}. El tipo de cambio del viaje la convierte a MXN en Disponible real.`}</FieldNote>
      )}
      {!account && (
        <AmountField
          label={`Saldo actual (${type === 'cash' ? currency : 'MXN'})`}
          value={balance}
          onChange={(v) => { setBalance(v); setError(null) }}
          invalid={error !== null}
        />
      )}
      {!account && openingBalance > 0 && !foreign && (
        <>
          <ChoiceField
            label="¿De dónde sale este saldo?"
            value={activeSource}
            onChange={setSource}
            options={[
              { value: 'opening', label: `De mi saldo sin origen (${money(openingBalance)})` },
              { value: 'new', label: 'Es dinero aparte' },
            ]}
          />
          <FieldNote>
            {activeSource === 'opening'
              ? 'Se transfiere desde Saldo sin origen, así no se cuenta dos veces.'
              : 'Se suma a lo que ya tienes. Úsalo solo si este dinero no estaba en tu saldo inicial.'}
          </FieldNote>
        </>
      )}
      {!account && foreign && (
        <FieldNote>
          Anota el efectivo que ya cambiaste. Define el viaje y el tipo de cambio en Viajes para que cuente en Disponible real.
        </FieldNote>
      )}
      {account ? (
        <FieldNote>El saldo se cambia con Ajustar saldo, para que quede registrado.</FieldNote>
      ) : (
        !isLiquid({ type, currency: 'MXN' }) && (
          <FieldNote>No cuenta en tu Disponible real. Si su saldo cambia por rendimientos, actualízalo desde aquí y reparte la diferencia en tus apartados.</FieldNote>
        )
      )}
      {availability && (
        <FieldNote>
          {availability.before === availability.after
            ? 'Tu Disponible real no cambia.'
            : `Tu Disponible real ${availability.after > availability.before ? 'sube' : 'baja'} ${money(Math.abs(availability.after - availability.before))}.`}
        </FieldNote>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={account ? 'Guardar cambios' : 'Guardar cuenta'} saving={saving} onCancel={onDone} />
    </form>
  )
}

export function CardForm({ card, onDone }: { card?: CreditCard; onDone: () => void }) {
  const [name, setName] = useState(card?.name ?? '')
  const [limit, setLimit] = useState(card ? moneyInput(card.limit) : '')
  const [debt, setDebt] = useState('')
  const [statementDay, setStatementDay] = useState(card ? String(card.statement_day) : '')
  const [dueDay, setDueDay] = useState(card ? String(card.due_day) : '')
  const [strategy, setStrategy] = useState<PaymentStrategy>(card?.payment_strategy ?? 'full')
  const today = new Date()
  const initialCut = card ? dateToIso(lastCut(card.statement_day, today)) : null
  const keeps = card?.statement_date != null && card.statement_date === initialCut
  const [statementBalance, setStatementBalance] = useState(keeps && card?.statement_balance != null ? moneyInput(card.statement_balance) : '')
  const [minimum, setMinimum] = useState(keeps && card?.minimum_payment != null ? moneyInput(card.minimum_payment) : '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const parsedStatementDay = parseDay(statementDay)
  const parsedDueDay = parseDay(dueDay)
  const cut = parsedStatementDay === null ? null : lastCut(parsedStatementDay, today)
  const askStatement =
    strategy !== 'full' &&
    cut !== null &&
    parsedDueDay !== null &&
    statementOpenForPayment({ statement_day: parsedStatementDay!, due_day: parsedDueDay }, today)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const limitValue = parseMoney(limit || '0')
    const debtValue = parseMoney(debt || '0')
    const statement = parsedStatementDay
    const due = parsedDueDay
    const statementValue = askStatement && statementBalance.trim() ? parseMoney(statementBalance) : null
    const minimumValue = askStatement && strategy === 'minimum' && minimum.trim() ? parseMoney(minimum) : null
    if (!name.trim()) return setError('Ponle un nombre corto, sin el número de la tarjeta.')
    if (limitValue === null || debtValue === null) return setError('Revisa el límite y la deuda.')
    if (statement === null || due === null) return setError('El día de corte y el de pago van del 1 al 31.')
    if ((statementBalance.trim() && askStatement && (statementValue === null || statementValue < 0)) || (minimumValue !== null && minimumValue < 0)) {
      return setError('Revisa el saldo al corte y el pago mínimo.')
    }
    if (minimum.trim() && askStatement && strategy === 'minimum' && minimumValue === null) return setError('Revisa el pago mínimo.')
    if (minimumValue !== null && statementValue !== null && minimumValue > statementValue) {
      return setError('El pago mínimo no puede ser mayor que el saldo al corte.')
    }

    setSaving(true)
    try {
      const entered = statementValue !== null || minimumValue !== null
      const fields = {
        name: name.trim(),
        limit: limitValue,
        statement_day: statement,
        due_day: due,
        payment_strategy: strategy,
        statement_balance: statementValue,
        minimum_payment: minimumValue,
        statement_date: entered && cut ? dateToIso(cut) : null,
      }
      if (card) await updateCard(card, fields)
      else await createCard({ ...fields, current_balance: debtValue })
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <TextField label="Nombre" value={name} onChange={setName} placeholder="Ej. TDC Oro" autoFocus />
      <AmountField label="Límite (MXN)" value={limit} onChange={setLimit} />
      {!card && <AmountField label="Deuda actual (MXN)" value={debt} onChange={setDebt} />}
      <div className="field-row">
        <TextField label="Día de corte" value={statementDay} onChange={setStatementDay} inputMode="numeric" placeholder="5" mono />
        <TextField label="Día de pago" value={dueDay} onChange={setDueDay} inputMode="numeric" placeholder="25" mono />
      </div>
      <ChoiceField label="Cómo la pagas" value={strategy} onChange={setStrategy} options={STRATEGIES} />
      {askStatement && cut && (
        <>
          <div className="field-row">
            <AmountField
              label="Saldo al último corte (MXN)"
              value={statementBalance}
              onChange={(v) => { setStatementBalance(v); setError(null) }}
            />
            {strategy === 'minimum' && (
              <AmountField label="Pago mínimo de este corte (MXN)" value={minimum} onChange={(v) => { setMinimum(v); setError(null) }} />
            )}
          </div>
          <FieldNote>
            {`Opcional. Es lo de tu estado de cuenta del corte del ${formatDate(cut)}. Déjalo vacío para calcularlo con tus movimientos.`}
            {keeps && card?.statement_balance != null && statementBalance !== moneyInput(card.statement_balance)
              ? ` Antes: ${money(card.statement_balance)} al corte.`
              : ''}
            {keeps && card?.minimum_payment != null && minimum !== moneyInput(card.minimum_payment) ? ` Antes: ${money(card.minimum_payment)} de mínimo.` : ''}
          </FieldNote>
        </>
      )}
      <FieldNote>
        {card
          ? 'La deuda se cambia con Ajustar saldo, para que quede registrada.'
          : 'Toda la deuda se aparta de tu Disponible real. Cómo la pagas solo cambia el monto de tu próximo pago.'}
      </FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={card ? 'Guardar cambios' : 'Guardar tarjeta'} saving={saving} onCancel={onDone} />
    </form>
  )
}
