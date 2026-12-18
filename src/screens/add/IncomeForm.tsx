import { useState, type FormEvent } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../../components/fields'
import { ACCOUNT_TYPE_LABEL, byDefaultOrder, selectable } from '../../db/accounts'
import { saveTransaction, saveErrorMessage } from '../../db/ledger'
import { isMainIncome } from '../../lib/cycle'
import { incomeRank, isRuleIncome, ruleMoves, scheduledIncomeMatches, suggestedIncomeLink } from '../../lib/incomeRules'
import { sumMoney } from '../../lib/money'
import type { AddFormProps } from './formProps'
import { isoToDate, todayIso } from '../../lib/dates'
import { formatDate, formatMoney } from '../../lib/format'
import { FUTURE_DATE, pickValid } from '../../lib/forms'
import { categoryOptions as categoryOptionsFor } from '../../lib/categories'
import { moneyInput, parseMoney } from '../../lib/parseAmount'
import { CategoryPicker } from '../../components/CategoryPicker'
import { NeedsAccount } from './NeedsAccount'
import { InstallmentPaymentNote } from './InstallmentPayment'
import { payInstallment } from '../../db/commitments'
import { installmentBeingPaid, type ExtraMode } from '../../lib/loans'

export function IncomeForm({ data, onDone, onNext, onOpenAccounts, prefill, editing }: AddFormProps) {
  const [amount, setAmount] = useState(prefill?.amount !== undefined ? moneyInput(prefill.amount) : '')
  const [accountId, setAccountId] = useState<string | null>(prefill?.account_id ?? null)
  const [categoryId, setCategoryId] = useState<string | null>(prefill?.category_id ?? null)
  const [date, setDate] = useState(prefill?.date ?? todayIso())
  const [notes, setNotes] = useState(prefill?.notes ?? '')
  const [link, setLink] = useState<string | null>(null)
  const categoryByKey = (key: string) => data.categories.find((c) => c.key === key)?.uuid ?? null
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [ruleChoice, setRuleChoice] = useState<'redo' | 'keep'>('redo')
  const [extraMode, setExtraMode] = useState<ExtraMode>('shorten')
  const installment = editing ? null : installmentBeingPaid(data, prefill?.loan_installment_id)

  // Bank and cash first: income rarely lands in a savings account, so it is never the default by list order.
  // Foreign cash is trip money only; income always lands in MXN.
  const accountOptions = selectable(data.accounts, [prefill?.account_id])
    .filter((a) => a.type !== 'unassigned' && a.currency === 'MXN')
    .sort(byDefaultOrder)
    .map((a) => ({ value: a.uuid, label: `${a.name} · ${ACCOUNT_TYPE_LABEL[a.type]}` }))
  const categoryOptions = categoryOptionsFor(data.categories, 'income', [prefill?.category_id])

  const fixedLink = Boolean(prefill?.loan_installment_id || (prefill?.recurring_id && !editing))
  const matches = fixedLink ? [] : scheduledIncomeMatches(data.recurring, data.transactions, date, editing?.uuid)
  const linkOptions = [
    ...matches.map((match) => ({
      value: `${match.item.uuid}|${match.occurrence}`,
      label: `${match.item.name} · ${formatDate(isoToDate(match.occurrence))}`,
    })),
    { value: '', label: 'No es un pago programado' },
  ]
  const key = (match: { item: { uuid: string }; occurrence: string }) => `${match.item.uuid}|${match.occurrence}`
  const suggested = suggestedIncomeLink(matches, parseMoney(amount), data.overrides)
  const editingLink = editing?.recurring_id && editing.occurrence ? `${editing.recurring_id}|${editing.occurrence}` : null
  const chosenLink = link ?? editingLink ?? (editing ? '' : suggested ? key(suggested) : '')
  const activeLink = fixedLink ? null : linkOptions.some((option) => option.value === chosenLink) ? chosenLink : ''
  const linkedMatch = matches.find((match) => key(match) === activeLink)
  const [linkedId, linkedOccurrence] = fixedLink
    ? [prefill?.recurring_id ?? null, prefill?.occurrence ?? null]
    : linkedMatch
      ? [linkedMatch.item.uuid, linkedMatch.occurrence]
      : [null, null]

  // A payday fills in its own account and category. Otherwise the category is Otros ingresos, so a refund or gift
  // is never treated as salary and never opens the savings rules.
  const linkedItem = linkedMatch?.item
  const defaultCategory =
    (prefill?.category_key ? categoryByKey(prefill.category_key) : null) ??
    linkedItem?.category_id ??
    categoryByKey(linkedItem && isMainIncome(linkedItem) ? 'contract_income' : 'other_income')
  const activeAccount = pickValid(accountId ?? linkedItem?.account_id ?? null, accountOptions)
  const activeCategory = pickValid(categoryId ?? defaultCategory, categoryOptions)

  if (data.loaded && accountOptions.length === 0) {
    return <NeedsAccount onOpenAccounts={onOpenAccounts} message="Agrega una cuenta de banco o efectivo para recibir ingresos." />
  }

  // An edit to what the savings rule read (amount, date, account) offers to take back what the rule set aside.
  const appliedRules = editing ? ruleMoves(editing.uuid, data.bucketMoves) : []
  const appliedTotal = sumMoney(appliedRules.map((move) => move.amount))
  const ruleInputsChanged =
    editing !== undefined &&
    appliedRules.length > 0 &&
    (parseMoney(amount) !== editing.amount || date !== editing.date || activeAccount !== editing.account_id)
  const redoRule = ruleInputsChanged && ruleChoice === 'redo'

  const clear = (setter: (value: string) => void) => (value: string) => {
    setter(value)
    setError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (date > todayIso()) return setError(FUTURE_DATE)
    if (!activeAccount) return setError('Elige la cuenta que recibe el ingreso.')

    const value = parseMoney(amount)
    if (value === null || value <= 0) return setError('Escribe un monto mayor a cero.')

    if (installment) {
      setSaving(true)
      try {
        await payInstallment(installment.loan, installment.row, data, {
          amount: value,
          date,
          account_id: activeAccount,
          cc_id: null,
          payment_method: null,
          category_id: activeCategory ?? null,
          notes: notes.trim(),
        }, extraMode)
        onDone()
      } catch (cause) {
        setError(saveErrorMessage(cause))
        setSaving(false)
      }
      return
    }

    setSaving(true)
    try {
      const savedId = await saveTransaction(editing, {
        type: 'income',
        amount: value,
        date,
        account_id: activeAccount,
        category_id: activeCategory ?? null,
        notes: notes.trim(),
        recurring_id: linkedId,
        occurrence: linkedOccurrence,
        loan_installment_id: prefill?.loan_installment_id ?? null,
      }, undefined, { reverseRuleMoves: redoRule })
      const saved = { type: 'income' as const, category_id: activeCategory ?? null, recurring_id: linkedId, date }
      const rule = incomeRank(saved, data.recurring)
      if ((!editing || redoRule) && onNext && rule && isRuleIncome(saved, data.categories, data.recurring)) {
        onNext('savings_rule', { income_tx_id: savedId, rule })
      } else {
        onDone()
      }
    } catch (cause) {
      setError(saveErrorMessage(cause))
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <AmountField label="Monto recibido (MXN)" value={amount} onChange={clear(setAmount)} invalid={error !== null} autoFocus />
      {activeAccount && <SelectField label="Cuenta" value={activeAccount} onChange={setAccountId} options={accountOptions} />}
      {activeCategory && (
        <CategoryPicker label="Tipo" categories={data.categories} kind="income" value={activeCategory} onChange={setCategoryId} keep={[prefill?.category_id]} />
      )}
      <TextField label="Fecha" type="date" value={date} onChange={setDate} max={todayIso()} mono />
      {matches.length > 0 && activeLink !== null && (
        <>
          <SelectField label="Pago programado" value={activeLink} onChange={setLink} options={linkOptions} />
          <FieldNote>
            {linkedMatch
              ? 'Así ese ingreso ya no aparece como pendiente en Inicio y Tiempo.'
              : 'Si este dinero es uno de tus ingresos programados, elígelo para que deje de aparecer como pendiente.'}
          </FieldNote>
        </>
      )}
      <TextField label="Nota" value={notes} onChange={setNotes} placeholder="Opcional" />
      {installment && <InstallmentPaymentNote target={installment} amount={parseMoney(amount)} mode={extraMode} onMode={setExtraMode} />}
      {editing && <FieldNote>Al guardar se revierte el saldo anterior y se aplica el nuevo.</FieldNote>}
      {ruleInputsChanged && (
        <>
          <ChoiceField
            label={`La regla de ahorro apartó ${formatMoney(appliedTotal, 'MXN')} con los datos anteriores`}
            value={ruleChoice}
            onChange={setRuleChoice}
            options={[
              { value: 'redo', label: 'Revertir y volver a aplicar' },
              { value: 'keep', label: 'Dejarlo como está' },
            ]}
          />
          <FieldNote>
            {redoRule
              ? 'Lo apartado (y lo transferido a ahorro) regresa a tu Disponible real y después eliges cuánto apartar con el monto nuevo.'
              : 'Tus apartados no cambian, aunque se calcularon con el monto anterior.'}
          </FieldNote>
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={editing ? 'Guardar cambios' : 'Guardar ingreso'} saving={saving} onCancel={onDone} />
    </form>
  )
}
