import type { AddPrefill } from '../../app/navigation'
import { useState, type FormEvent } from 'react'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, SelectField, TextField } from '../../components/fields'
import { selectable } from '../../db/accounts'
import { deleteTransaction, saveTransaction, saveErrorMessage } from '../../db/ledger'
import { UNCATEGORIZED_KEY } from '../../db/seed'
import type { AccountType, PaymentMethod, Place, RecurringItem, RecurringOverride } from '../../db/types'
import type { AddFormProps } from './formProps'
import { isoToDate, todayIso } from '../../lib/dates'
import { formatDate, formatMoney } from '../../lib/format'
import { isBillOccurrenceDone, linkedBillPaid, occurrenceAmount, overrideIndex, scheduledBillMatches } from '../../lib/cycle'
import { isForeignCash, isMxn, toMxn, tripForCurrency, tripsOn } from '../../lib/fx'
import { isMsi, MSI_TERMS, msiPurchase, msiSchedule, shortenMsi } from '../../lib/msi'
import { FUTURE_DATE, pickValid } from '../../lib/forms'
import { categoryOptions as categoryOptionsFor } from '../../lib/categories'
import { roundMoney } from '../../lib/money'
import { moneyInput, parseAmount, parseMoney } from '../../lib/parseAmount'
import { CategoryPicker } from '../../components/CategoryPicker'
import { NeedsAccount } from './NeedsAccount'
import { InstallmentPaymentNote } from './InstallmentPayment'
import { ensureBillOccurrenceOpen, markBillOccurrenceDone, payInstallment } from '../../db/commitments'
import { installmentBeingPaid, type ExtraMode } from '../../lib/loans'
import { ProductLines } from './ProductLines'
import { planLines, resolvePlace, type PlaceDraft } from '../../db/priceBook'
import { emptyLine, lineToDraft, NEW_PLACE, type LineDraft } from '../../lib/priceBook'

const METHOD_LABEL: Record<PaymentMethod, string> = {
  bank: 'Banco',
  cash: 'Efectivo',
  credit_card: 'TDC',
  unassigned: 'Sin origen',
}

const MSI_NONE = 1

const MSI_OPTIONS = [
  { value: String(MSI_NONE), label: 'No' },
  ...MSI_TERMS.map((term) => ({ value: String(term), label: String(term) })),
]

const METHOD_FOR_ACCOUNT: Record<AccountType, PaymentMethod | null> = {
  checking: 'bank',
  cash: 'cash',
  unassigned: 'unassigned',
  savings: null,
}

/**
 * Gasto, or with `refund` a Reembolso: the user types a positive amount and it is saved as a negative expense, which
 * lowers card debt or returns money to the account without counting as income. Editing a refund opens in this mode.
 */
export function ExpenseForm({ data, onDone, onNext, onOpenAccounts, onPlanWish, prefill, editing, refundMode = false }: AddFormProps & { refundMode?: boolean }) {
  const isRefund = refundMode || (editing !== undefined && editing.amount < 0)
  const [amount, setAmount] = useState(() => {
    if (editing?.original_amount != null) return moneyInput(Math.abs(editing.original_amount))
    if (prefill?.amount !== undefined) return moneyInput(isRefund ? Math.abs(prefill.amount) : prefill.amount)
    return ''
  })
  const [method, setMethod] = useState<PaymentMethod | null>(null)
  const [sourceId, setSourceId] = useState<string | null>(prefill?.cc_id ?? prefill?.account_id ?? null)
  const [rateOverride, setRateOverride] = useState(
    editing?.fx_rate != null ? moneyInput(editing.fx_rate) : '',
  )
  /** During a trip, card spends default to the trip currency; the user can switch back to MXN. */
  const [cardInTripCurrency, setCardInTripCurrency] = useState(
    () => (editing ? editing.original_amount != null : true),
  )
  const [categoryId, setCategoryId] = useState<string | null>(prefill?.category_id ?? null)
  const [date, setDate] = useState(prefill?.date ?? todayIso())
  const [notes, setNotes] = useState(prefill?.notes ?? '')
  const prefillAccount = data.accounts.find((a) => a.uuid === prefill?.account_id)
  const prefillMethod = prefill?.cc_id ? 'credit_card' : prefillAccount ? METHOD_FOR_ACCOUNT[prefillAccount.type] : null
  const prefillCategory = data.categories.find((c) => c.key === prefill?.category_key)?.uuid ?? null
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const existingLines = editing ? data.lines.filter((line) => line.transaction_id === editing.uuid) : []
  const [showLines, setShowLines] = useState(existingLines.length > 0)
  const [lines, setLines] = useState<LineDraft[]>(() => (existingLines.length > 0 ? existingLines.map((line) => lineToDraft(line, data.items)) : [emptyLine()]))
  const [placeId, setPlaceId] = useState(editing?.place_id ?? '')
  const [placeDraft, setPlaceDraft] = useState<PlaceDraft>({ name: '', kind: 'supermarket', area: '' })
  const [invalidLine, setInvalidLine] = useState<string | null>(null)
  const [msiMonths, setMsiMonths] = useState(String(editing?.msi_months ?? MSI_NONE))
  const [shortenChoice, setShortenChoice] = useState('')
  const [link, setLink] = useState<string | null>(null)
  const [extraMode, setExtraMode] = useState<ExtraMode>('shorten')
  const [coverPrompt, setCoverPrompt] = useState<{
    item: RecurringItem
    occurrence: string
    override: RecurringOverride
  } | null>(null)
  const installment = editing ? null : installmentBeingPaid(data, prefill?.loan_installment_id)

  const keep = [prefill?.account_id, prefill?.cc_id]
  const accounts = selectable(data.accounts, keep)
  const sourcesByMethod: Record<PaymentMethod, { value: string; label: string }[]> = {
    bank: accounts.filter((a) => a.type === 'checking' && isMxn(a.currency)).map((a) => ({ value: a.uuid, label: a.name })),
    cash: accounts
      .filter((a) => a.type === 'cash')
      .map((a) => ({
        value: a.uuid,
        label: isMxn(a.currency) ? a.name : `${a.name} · ${a.currency}`,
      })),
    credit_card: selectable(data.cards, keep).map((c) => ({ value: c.uuid, label: c.name })),
    unassigned: accounts
      .filter((a) => a.type === 'unassigned' && (a.current_balance !== 0 || a.uuid === prefill?.account_id))
      .map((a) => ({ value: a.uuid, label: `${a.name} · ${formatMoney(a.current_balance, a.currency)}` })),
  }
  const methodOptions = (Object.keys(METHOD_LABEL) as PaymentMethod[])
    .filter((m) => sourcesByMethod[m].length > 0)
    .map((m) => ({ value: m, label: METHOD_LABEL[m] }))

  const activeMethod = pickValid(method ?? prefillMethod, methodOptions)
  const sources = activeMethod ? sourcesByMethod[activeMethod] : []
  const activeSource = pickValid(sourceId, sources)

  const categoryOptions = categoryOptionsFor(data.categories, 'expense', [prefill?.category_id])
  const fallbackCategory = data.categories.find((c) => c.key === UNCATEGORIZED_KEY)?.uuid ?? null
  const activeCategory = pickValid(categoryId ?? prefillCategory ?? fallbackCategory, categoryOptions)

  const typedAmount = parseMoney(amount)
  const parsedAmount = typedAmount === null ? null : isRefund ? -Math.abs(typedAmount) : typedAmount

  // A bill typed by hand can settle its scheduled occurrence, so it is not reserved and spent twice. Never preselected.
  const fixedLink = Boolean(prefill?.loan_installment_id || (prefill?.recurring_id && !editing) || editing?.loan_id || editing?.plan_item_id)
  /** What "¿Es un gasto futuro?" carries to a deseo or a one-time bill: no date, since this form only takes past dates. */
  const futureDraft = (): AddPrefill => ({
    amount: parsedAmount !== null && parsedAmount > 0 ? parsedAmount : undefined,
    notes: notes.trim() || undefined,
    category_id: activeCategory ?? null,
    ...(activeMethod === 'credit_card' ? { cc_id: activeSource ?? null } : { account_id: activeSource ?? null }),
  })
  const billMatches = fixedLink || parsedAmount === null || parsedAmount <= 0
    ? []
    : scheduledBillMatches(data.recurring, data.transactions, date, parsedAmount, data.overrides, editing?.uuid)
  const linkOptions = [
    { value: '', label: 'No es un pago fijo' },
    ...billMatches.map((match) => ({
      value: `${match.item.uuid}|${match.occurrence}`,
      label: `${match.item.name} · ${formatDate(isoToDate(match.occurrence))}${match.amount === null ? '' : ` · ${formatMoney(match.amount, 'MXN')}`}`,
    })),
  ]
  const editingLink = editing?.recurring_id && editing.occurrence ? `${editing.recurring_id}|${editing.occurrence}` : null
  const chosenLink = link ?? editingLink ?? ''
  const activeLink = linkOptions.some((option) => option.value === chosenLink) ? chosenLink : ''
  const linkedMatch = billMatches.find((match) => `${match.item.uuid}|${match.occurrence}` === activeLink)
  const [linkedId, linkedOccurrence] = fixedLink
    ? [prefill?.recurring_id ?? null, prefill?.occurrence ?? null]
    : linkedMatch
      ? [linkedMatch.item.uuid, linkedMatch.occurrence]
      : [null, null]
  function chooseLink(value: string) {
    setLink(value)
    const match = billMatches.find((row) => `${row.item.uuid}|${row.occurrence}` === value)
    if (match?.item.category_id && categoryId === null) setCategoryId(match.item.category_id)
  }

  const activeCard = activeMethod === 'credit_card' ? data.cards.find((c) => c.uuid === activeSource) : undefined
  const activeAccount = activeMethod && activeMethod !== 'credit_card' ? data.accounts.find((a) => a.uuid === activeSource) : undefined
  const tripToday = tripsOn(data.fxTrips, date)[0]
  const cashTrip =
    activeAccount && isForeignCash(activeAccount)
      ? tripForCurrency(data.fxTrips, date, activeAccount.currency as Exclude<typeof activeAccount.currency, 'MXN'>)
      : undefined
  const useCardTrip = Boolean(activeCard && tripToday && (cardInTripCurrency || editing?.original_amount != null))
  const cardTrip = useCardTrip ? tripToday : undefined
  const travelCurrency = cashTrip?.currency ?? (cardTrip && activeMethod === 'credit_card' ? cardTrip.currency : null)
  const tripRate = cashTrip?.rate_to_mxn ?? cardTrip?.rate_to_mxn ?? null
  const typedRate = rateOverride !== '' ? parseMoney(rateOverride) : tripRate
  const entryCurrency = travelCurrency ?? (activeAccount && !isMxn(activeAccount.currency) ? activeAccount.currency : 'MXN')
  const foreignEntry = entryCurrency !== 'MXN' && typedRate !== null && typedRate > 0
  // Typed amount is in entry currency; ledger amount for cards is MXN, for foreign cash stays foreign.
  const ledgerAmount =
    parsedAmount === null
      ? null
      : foreignEntry && activeMethod === 'credit_card'
        ? (isRefund ? -1 : 1) * toMxn(Math.abs(parsedAmount), typedRate!)
        : parsedAmount
  // A wish bought with money from Ahorro apartados: those transfers stay as they were when the amount is edited.
  const wishDraws = editing?.plan_item_id
    ? data.transactions.filter((tx) => tx.type === 'transfer' && tx.plan_item_id === editing.plan_item_id)
    : []
  const wishDrawn = wishDraws.reduce((sum, tx) => sum + tx.amount, 0)
  const creditLeft = activeCard
    ? roundMoney(activeCard.limit - activeCard.current_balance + (editing?.cc_id === activeCard.uuid ? editing.amount : 0))
    : 0
  const canMsi = Boolean(activeCard) && !prefill?.loan_installment_id && !linkedId && (ledgerAmount === null || ledgerAmount > 0)
  const months = canMsi ? Number(msiMonths) : MSI_NONE
  const msiCharges = activeCard && months > MSI_NONE && ledgerAmount !== null && ledgerAmount > 0
    ? msiSchedule({ date, amount: ledgerAmount, months }, activeCard.statement_day)
    : []
  const refund = ledgerAmount !== null && ledgerAmount < 0 ? -ledgerAmount : 0
  const msiPlansOnCard = activeCard && refund > 0 && !editing && !prefill?.loan_installment_id && !prefill?.recurring_id
    ? data.transactions.filter((tx) => isMsi(tx) && tx.cc_id === activeCard.uuid && tx.amount >= refund)
    : []
  const chosenPlan = msiPlansOnCard.find((tx) => tx.uuid === shortenChoice)
  const shortened = chosenPlan ? shortenMsi(msiPurchase(chosenPlan), refund) : null
  const shortenedCharges = chosenPlan && shortened && shortened !== 'delete' && activeCard
    ? msiSchedule({ date: chosenPlan.date, amount: shortened.amount, months: shortened.months }, activeCard.statement_day)
    : []

  if (data.loaded && methodOptions.length === 0) {
    return <NeedsAccount onOpenAccounts={onOpenAccounts} />
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (date > todayIso()) return setError(FUTURE_DATE)
    const typed = parsedAmount
    if (typed === null || typed === 0) return setError('Escribe un monto mayor a cero.')
    if (!isRefund && typed < 0) return setError('Escribe un monto mayor a cero. Si te devolvieron dinero, usa Agregar → Reembolso.')
    if (!activeMethod || !activeSource) return setError('Elige con qué pagaste.')
    if (travelCurrency && (typedRate === null || typedRate <= 0)) {
      return setError('Define el tipo de cambio del viaje o edítalo aquí.')
    }
    if (activeAccount && isForeignCash(activeAccount) && !cashTrip && !editing) {
      return setError(`No hay un viaje activo en ${activeAccount.currency} para esta fecha. Créalo en Viajes.`)
    }
    const value = ledgerAmount
    if (value === null || value === 0) return setError('Escribe un monto mayor a cero.')
    if (msiPlansOnCard.length > 0 && shortenChoice === '') return setError('Elige si este reembolso acorta un plan a meses.')
    if (chosenPlan && shortened) {
      setSaving(true)
      try {
        if (shortened === 'delete') await deleteTransaction(chosenPlan)
        else await saveTransaction(chosenPlan, { type: chosenPlan.type, date: chosenPlan.date, amount: shortened.amount, msi_months: shortened.months })
        onDone()
      } catch (cause) {
        setError(saveErrorMessage(cause))
        setSaving(false)
      }
      return
    }

    const withLines = showLines && value > 0 && entryCurrency === 'MXN'
    let place: Place | null = null
    let newPlace: Place | null = null
    if (withLines && placeId === NEW_PLACE) {
      const resolved = resolvePlace(placeDraft, data.places)
      if ('error' in resolved) return setError(resolved.error)
      place = resolved.place
      newPlace = resolved.created ? resolved.place : null
    } else if (withLines) {
      place = data.places.find((p) => p.uuid === placeId) ?? null
    }
    const plan = withLines
      ? planLines(lines, { items: data.items, place, newPlace, date, categoryId: activeCategory ?? null, parse: parseAmount })
      : null
    if (plan && 'error' in plan) {
      setInvalidLine(plan.key ?? null)
      return setError(plan.error)
    }
    const buildLines = plan ? plan.build : existingLines.length > 0 ? () => ({ lines: [], items: [], places: [] }) : undefined

    const trip = cashTrip ?? cardTrip
    const fxFields =
      foreignEntry && trip && activeMethod === 'credit_card'
        ? {
            currency: trip.currency,
            original_amount: typed,
            fx_rate: typedRate!,
            fx_trip_id: trip.uuid,
          }
        : activeAccount && isForeignCash(activeAccount)
          ? {
              currency: activeAccount.currency,
              original_amount: null,
              fx_rate: typedRate,
              fx_trip_id: trip?.uuid ?? null,
            }
          : {
              currency: 'MXN' as const,
              original_amount: null,
              fx_rate: null,
              fx_trip_id: null,
            }

    setSaving(true)
    if (installment) {
      try {
        await payInstallment(installment.loan, installment.row, data, {
          amount: value,
          date,
          payment_method: activeMethod,
          account_id: activeMethod === 'credit_card' ? null : activeSource,
          cc_id: activeMethod === 'credit_card' ? activeSource : null,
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
    try {
      let openOverride: RecurringOverride | undefined
      const linkedItem =
        linkedId && linkedOccurrence ? data.recurring.find((row) => row.uuid === linkedId && row.type === 'bill') : undefined
      if (linkedItem && linkedOccurrence) {
        const existing = data.overrides.find((row) => row.recurring_id === linkedItem.uuid && row.occurrence === linkedOccurrence)
        openOverride = await ensureBillOccurrenceOpen(linkedItem, linkedOccurrence, existing)
      }
      await saveTransaction(editing, {
        type: 'expense',
        amount: value,
        date,
        payment_method: activeMethod,
        account_id: activeMethod === 'credit_card' ? null : activeSource,
        cc_id: activeMethod === 'credit_card' ? activeSource : null,
        category_id: activeCategory ?? null,
        place_id: withLines ? (place?.uuid ?? null) : (editing?.place_id ?? null),
        notes: notes.trim(),
        recurring_id: linkedId,
        occurrence: linkedOccurrence,
        loan_installment_id: prefill?.loan_installment_id ?? null,
        msi_months: activeMethod === 'credit_card' && value > 0 && months > MSI_NONE ? months : null,
        ...fxFields,
      }, buildLines)
      if (linkedItem && linkedOccurrence && openOverride && !isBillOccurrenceDone(linkedItem.uuid, linkedOccurrence, [openOverride])) {
        const overrides = overrideIndex([openOverride])
        const reserved = occurrenceAmount(linkedItem, linkedOccurrence, overrides)
        const prior = linkedBillPaid(data.transactions, linkedItem.uuid, linkedOccurrence, editing?.uuid)
        const paid = roundMoney(prior + value)
        if (reserved !== null && paid >= reserved) {
          setCoverPrompt({ item: linkedItem, occurrence: linkedOccurrence, override: openOverride })
          setSaving(false)
          return
        }
      }
      onDone()
    } catch (cause) {
      setError(saveErrorMessage(cause))
      setSaving(false)
    }
  }

  if (coverPrompt) {
    return (
      <div className="form">
        <FieldNote>
          {`Gasto guardado. Los gastos cubren ${coverPrompt.item.name} del ${formatDate(isoToDate(coverPrompt.occurrence))}. ¿Marcar como listo?`}
        </FieldNote>
        <div className="panel-verbs">
          <button
            type="button"
            className="panel-verb"
            onClick={() => {
              void markBillOccurrenceDone(coverPrompt.item, coverPrompt.occurrence, coverPrompt.override)
                .then(() => onDone())
                .catch(() => setError('No se pudo marcar como listo. Intenta de nuevo.'))
            }}
          >
            Sí, marcar listo
          </button>
          <button type="button" className="panel-verb" onClick={() => onDone()}>
            Seguir abierto
          </button>
        </div>
        {error && <FieldError>{error}</FieldError>}
      </div>
    )
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <AmountField
        label={isRefund ? `Monto devuelto (${entryCurrency})` : `Monto (${entryCurrency})`}
        value={amount}
        onChange={(v) => { setAmount(v); setError(null); setShortenChoice('') }}
        invalid={error !== null}
        autoFocus
      />
      {activeMethod && (
        <ChoiceField label="Método" value={activeMethod} onChange={setMethod} options={methodOptions} />
      )}
      {sources.length > 1 && activeSource && (
        <SelectField label={activeMethod === 'credit_card' ? 'Tarjeta' : 'Cuenta'} value={activeSource} onChange={(id) => { setSourceId(id); setShortenChoice('') }} options={sources} />
      )}
      {activeCard && tripToday && (
        <ChoiceField
          label="Moneda del gasto"
          value={cardInTripCurrency ? tripToday.currency : 'MXN'}
          onChange={(value) => {
            setCardInTripCurrency(value !== 'MXN')
            setError(null)
          }}
          options={[
            { value: tripToday.currency, label: tripToday.currency },
            { value: 'MXN', label: 'MXN' },
          ]}
        />
      )}
      {travelCurrency && tripRate != null && (
        <>
          <AmountField
            label={`Tipo de cambio (MXN por 1 ${travelCurrency})`}
            value={rateOverride !== '' ? rateOverride : moneyInput(tripRate)}
            onChange={(v) => { setRateOverride(v); setError(null) }}
          />
          {foreignEntry && activeMethod === 'credit_card' && ledgerAmount !== null && (
            <FieldNote>
              {`Se estima ${formatMoney(Math.abs(ledgerAmount), 'MXN')} en la deuda. Es un estimado; al llegar el estado de cuenta puedes ajustar.`}
            </FieldNote>
          )}
          {foreignEntry && activeAccount && isForeignCash(activeAccount) && (
            <FieldNote>
              {`Baja el efectivo en ${activeAccount.currency}. En Disponible real cuenta como ${formatMoney(toMxn(Math.abs(parsedAmount ?? 0), typedRate!), 'MXN')}.`}
            </FieldNote>
          )}
        </>
      )}
      {activeCategory && (
        <CategoryPicker categories={data.categories} kind="expense" value={activeCategory} onChange={setCategoryId} keep={[prefill?.category_id]} />
      )}
      <TextField label="Fecha" type="date" value={date} onChange={setDate} max={todayIso()} mono />
      {!editing && !isRefund && !fixedLink && (onPlanWish || onNext) && (
        <>
          <FieldNote>¿Es un gasto futuro? Aquí solo se registra lo que ya pasó. Planéalo como deseo, o como pago único si es una factura que debes.</FieldNote>
          <div className="panel-verbs">
            {onPlanWish && (
              <button type="button" className="panel-verb" onClick={() => onPlanWish(futureDraft())}>
                Deseo en Planear
              </button>
            )}
            {onNext && (
              <button type="button" className="panel-verb" onClick={() => onNext('recurring', futureDraft())}>
                Pago único
              </button>
            )}
          </div>
        </>
      )}
      {billMatches.length > 0 && (
        <>
          <SelectField label="¿Es un pago programado?" value={activeLink} onChange={chooseLink} options={linkOptions} />
          {linkedMatch ? (
            <FieldNote>
              {`Este gasto baja el restante de ${linkedMatch.item.name} del ${formatDate(isoToDate(linkedMatch.occurrence))}. Puedes registrar más a ese mismo pago fijo.`}
              {linkedMatch.amount !== null
                ? ` Restante ${formatMoney(linkedMatch.amount, 'MXN')}.`
                : ''}
            </FieldNote>
          ) : (
            <FieldNote>Si este gasto paga uno de tus pagos programados, elígelo para no contarlo dos veces.</FieldNote>
          )}
        </>
      )}
      <TextField label="Nota" value={notes} onChange={setNotes} placeholder="Opcional" />
      {parsedAmount !== null && parsedAmount < 0 ? null : showLines ? (
        <>
          <ProductLines
            lines={lines}
            onLines={(next) => { setLines(next); setError(null); setInvalidLine(null) }}
            items={data.items}
            places={data.places}
            placeId={placeId}
            onPlaceId={setPlaceId}
            placeDraft={placeDraft}
            onPlaceDraft={setPlaceDraft}
            invalidKey={invalidLine}
            amount={parsedAmount}
            onUseSum={(sum) => setAmount(moneyInput(sum))}
          />
          <button type="button" className="panel-verb" onClick={() => { setShowLines(false); setError(null); setInvalidLine(null) }}>
            {existingLines.length > 0 ? 'Quitar productos de este gasto' : 'Sin productos'}
          </button>
        </>
      ) : (
        <button type="button" className="panel-verb" onClick={() => setShowLines(true)}>
          + Productos (opcional)
        </button>
      )}
      {canMsi && <ChoiceField label="Meses sin intereses" value={msiMonths} onChange={setMsiMonths} options={MSI_OPTIONS} />}
      {activeCard && activeCard.limit > 0 && ledgerAmount !== null && ledgerAmount > creditLeft && (
        <FieldNote>
          <span className="text-amber">{`Rebasa el límite de ${activeCard.name} por ${formatMoney(roundMoney(ledgerAmount - creditLeft), 'MXN')}.`}</span>
          {` Te quedan ${formatMoney(Math.max(0, creditLeft), 'MXN')} de crédito. Revisa el monto o la tarjeta.`}
        </FieldNote>
      )}
      {msiCharges.length > 0 && activeCard ? (
        <FieldNote>
          {`${msiCharges.length} mensualidades de ${formatMoney(msiCharges[0].amount, 'MXN')}, del corte del ${formatDate(msiCharges[0].date)} al del ${formatDate(msiCharges[msiCharges.length - 1].date)}. `}
          La deuda sube el total, pero tu Disponible real solo aparta la mensualidad de cada corte.
        </FieldNote>
      ) : activeMethod === 'credit_card' ? (
        <FieldNote>Con tarjeta tu banco no cambia. Sube la deuda y baja tu Disponible real.</FieldNote>
      ) : null}
      {wishDrawn > 0 && parsedAmount !== null && parsedAmount !== editing?.amount && (
        <FieldNote>
          {`Esta compra trajo ${formatMoney(wishDrawn, 'MXN')} de tus apartados de ahorro. Cambiar el monto no cambia esas transferencias: si sobró o faltó, ajústalo en Ahorro o con una transferencia.`}
        </FieldNote>
      )}
      {installment ? (
        <InstallmentPaymentNote target={installment} amount={parsedAmount} mode={extraMode} onMode={setExtraMode} />
      ) : editing ? (
        <FieldNote>Al guardar se revierte el saldo anterior y se aplica el nuevo.</FieldNote>
      ) : prefill?.recurring_id || prefill?.loan_installment_id ? (
        <FieldNote>
          {prefill?.loan_installment_id
            ? 'Este pago ya estaba apartado. Al guardarlo, tu Disponible real no cambia.'
            : 'Este pago fijo baja su restante al guardar. Puedes registrar más gastos al mismo hasta marcarlo listo.'}
        </FieldNote>
      ) : (
        isRefund && <FieldNote>Con tarjeta baja la deuda; en banco o efectivo regresa a la cuenta. Resta del gasto de su categoría y no cuenta como ingreso.</FieldNote>
      )}
      {msiPlansOnCard.length > 0 && (
        <>
          <ChoiceField
            label="¿Acorta un plan a meses?"
            value={shortenChoice}
            onChange={setShortenChoice}
            options={[
              { value: 'none', label: 'No, solo baja la deuda' },
              ...msiPlansOnCard.map((tx) => ({
                value: tx.uuid,
                label: `Acortar · ${tx.notes.trim() || formatDate(isoToDate(tx.date))} · ${formatMoney(tx.amount, 'MXN')}`,
              })),
            ]}
          />
          {chosenPlan && shortened === 'delete' && (
            <FieldNote>{`Se cancela esa compra y la deuda baja ${formatMoney(chosenPlan.amount, 'MXN')}. No se agrega otro movimiento.`}</FieldNote>
          )}
          {chosenPlan && shortened && shortened !== 'delete' && shortenedCharges.length > 0 && (
            <FieldNote>
              {`La compra queda en ${formatMoney(shortened.amount, 'MXN')} a ${shortened.months} meses, ${formatMoney(shortenedCharges[0].amount, 'MXN')} por corte hasta el ${formatDate(shortenedCharges[shortenedCharges.length - 1].date)}. La deuda baja ${formatMoney(refund, 'MXN')}. No se agrega otro movimiento.`}
            </FieldNote>
          )}
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={editing ? 'Guardar cambios' : isRefund ? 'Guardar reembolso' : 'Guardar gasto'} saving={saving} onCancel={onDone} />
    </form>
  )
}
