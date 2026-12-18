import { useState, type FormEvent } from 'react'
import { AmountField, FieldError, FieldNote, FormActions, SelectField } from '../../components/fields'
import { FooterHint } from '../../components/hud'
import { isLiquid } from '../../db/accounts'
import { applyCalendarRule, type RuleMove } from '../../db/buckets'
import { saveErrorMessage } from '../../db/ledger'
import type { Account } from '../../db/types'
import { isHeldInLiquid, ruleTransferTarget } from '../../lib/buckets'
import { formatDate, formatMoney } from '../../lib/format'
import { roundMoney } from '../../lib/money'
import { moneyInput, parseMoney } from '../../lib/parseAmount'
import { dueCalendarRules, suggestCalendarRule, triggerSummary } from '../../lib/savingsRules'
import { moneySnapshot } from '../../lib/snapshot'
import type { AddFormProps } from './formProps'

const money = (value: number) => formatMoney(value, 'MXN')

function fundingOptions(accounts: Account[]): Account[] {
  return accounts.filter((account) => !account.archived && isLiquid(account))
}

export function CalendarRuleForm({ data, onDone, prefill }: AddFormProps) {
  const today = new Date()
  const due = dueCalendarRules(data.savingsRules, today, data.bucketMoves)
  const preselected = prefill?.savings_rule_id
    ? due.find((row) => row.rule.uuid === prefill.savings_rule_id && row.period === (prefill.rule_period ?? row.period))
    : due[0]
  const [ruleKey, setRuleKey] = useState(preselected ? `${preselected.rule.uuid}|${preselected.period}` : '')
  const selected = due.find((row) => `${row.rule.uuid}|${row.period}` === ruleKey) ?? preselected ?? due[0]
  const liquid = fundingOptions(data.accounts)
  const [accountId, setAccountId] = useState(liquid[0]?.uuid ?? '')
  const account = liquid.find((row) => row.uuid === accountId) ?? liquid[0]
  const snapshot = moneySnapshot(data, today)
  const available = snapshot.breakdown.total
  const suggestion =
    selected && suggestCalendarRule(selected.rule, data.buckets, Math.max(0, available), formatDate(selected.dueDate))
  const [amount, setAmount] = useState(suggestion ? moneyInput(suggestion.amount) : '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  if (due.length === 0) {
    return <FooterHint>No hay reglas de fecha pendientes. Llegan el día del disparo en Inicio.</FooterHint>
  }
  if (!selected || !suggestion?.bucket) {
    return <FooterHint>Esa regla ya no está pendiente o su apartado no existe.</FooterHint>
  }
  if (!account) {
    return <FooterHint>Agrega una cuenta de banco o efectivo para aplicar la regla.</FooterHint>
  }

  const value = parseMoney(amount || '0')
  const transferTo = ruleTransferTarget(suggestion.bucket, account, data.accounts)
  const leavesLiquid = isHeldInLiquid(suggestion.bucket, data.accounts) || Boolean(transferTo)
  const after = roundMoney(available - (leavesLiquid ? value ?? 0 : 0))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (value === null || value < 0) return setError('Revisa el monto.')
    if (!suggestion?.bucket || !account || !selected) return
    const moves: RuleMove[] = value > 0 ? [{ bucket: suggestion.bucket, amount: value, reason: suggestion.reason }] : []
    setSaving(true)
    try {
      await applyCalendarRule({
        ruleId: selected.rule.uuid,
        period: selected.period,
        fundingAccount: account,
        accounts: data.accounts,
        moves,
      })
      onDone()
    } catch (cause) {
      setError(saveErrorMessage(cause))
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {!prefill?.savings_rule_id && (
        <SelectField
          label="Regla"
          value={`${selected.rule.uuid}|${selected.period}`}
          onChange={(next) => {
            setRuleKey(next)
            const row = due.find((item) => `${item.rule.uuid}|${item.period}` === next)
            const nextSuggestion = row && suggestCalendarRule(row.rule, data.buckets, Math.max(0, available), formatDate(row.dueDate))
            setAmount(nextSuggestion ? moneyInput(nextSuggestion.amount) : '')
            setError(null)
          }}
          options={due.map((row) => ({
            value: `${row.rule.uuid}|${row.period}`,
            label: `${row.rule.name} · ${triggerSummary(row.rule.trigger)} · ${formatDate(row.dueDate)}`,
          }))}
        />
      )}
      {prefill?.savings_rule_id && (
        <FieldNote>{`${selected.rule.name} · ${triggerSummary(selected.rule.trigger)} · ${formatDate(selected.dueDate)}.`}</FieldNote>
      )}
      <SelectField
        label="Desde qué cuenta"
        value={account.uuid}
        onChange={setAccountId}
        options={liquid.map((row) => ({ value: row.uuid, label: row.name }))}
      />
      <AmountField label={`A ${suggestion.bucket.name} (MXN)`} value={amount} onChange={(v) => { setAmount(v); setError(null) }} autoFocus />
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
      {transferTo && value !== null && value > 0 && (
        <FieldNote>{`Al apartar se transfiere ${money(value)} de ${account.name} a ${transferTo.name}.`}</FieldNote>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={value === 0 ? 'Listo' : 'Apartar'} saving={saving} onCancel={onDone} cancelLabel="Omitir" />
    </form>
  )
}
