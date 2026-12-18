import { saveErrorMessage } from '../../db/ledger'
import { useState, type FormEvent } from 'react'
import { AmountField, FieldError, FieldNote, FormActions, SelectField } from '../../components/fields'
import { FooterHint } from '../../components/hud'
import { isLiquid } from '../../db/accounts'
import { applyIncomeRule, BUCKET_SOURCE_LABEL, type RuleMove } from '../../db/buckets'
import type { Account, SavingsBucket, Transaction } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { isHeldInLiquid, ruleTransferTarget } from '../../lib/buckets'
import { isoToDate } from '../../lib/dates'
import { formatDate, formatMoney } from '../../lib/format'
import {
  fitInOrder,
  incomeRank,
  isRuleIncome,
  planFirstIncome,
  unpaidBeforeIncome,
  RULE_SOURCE,
  ruleMoves,
  type IncomeRule,
} from '../../lib/incomeRules'
import { roundMoney } from '../../lib/money'
import { moneyInput, parseMoney } from '../../lib/parseAmount'
import {
  cyclePriorIncomeAmount,
  effectiveRules,
  PERCENT_BASE_LABEL,
  suggestRuleMoves,
  systemRule,
} from '../../lib/savingsRules'
import { moneySnapshot } from '../../lib/snapshot'
import { invoiceCommitments } from '../../lib/cycle'
import type { AddFormProps } from './formProps'

const RECENT_DAYS = 62

const money = (value: number) => formatMoney(value, 'MXN')

function Row({ label, value, strong = false, tone }: { label: string; value: number; strong?: boolean; tone?: 'amber' | 'heat' }) {
  return (
    <div className={strong ? 'dossier-total' : 'readout'}>
      <span className={strong ? undefined : 'dim'}>{label}</span>
      <span className={`mono${tone ? ` text-${tone}` : ''}`}>{money(value)}</span>
    </div>
  )
}

function incomeLabel(tx: Transaction, data: MoneyData): string {
  const category = data.categories.find((c) => c.uuid === tx.category_id)?.name ?? 'Ingreso'
  return `${formatDate(isoToDate(tx.date))} · ${category} · ${money(tx.amount)}`
}

export function IncomeRuleForm({ data, onDone, prefill }: AddFormProps) {
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - RECENT_DAYS)
  const candidates = data.transactions
    .filter((tx) => isRuleIncome(tx, data.categories, data.recurring) && (isoToDate(tx.date) >= cutoff || tx.uuid === prefill?.income_tx_id))
    .sort((a, b) => b.date.localeCompare(a.date))
  const [txId, setTxId] = useState(prefill?.income_tx_id ?? candidates[0]?.uuid ?? '')
  const tx = candidates.find((candidate) => candidate.uuid === txId) ?? candidates[0]
  const [rule, setRule] = useState<IncomeRule | null>(prefill?.rule ?? null)
  const activeRule = rule ?? (tx && incomeRank(tx, data.recurring)) ?? 'first'
  const account = data.accounts.find((a) => a.uuid === tx?.account_id)

  if (!tx) return <FooterHint>Registra tu ingreso principal para aplicar las reglas de ahorro.</FooterHint>
  if (!account) return <FooterHint>La cuenta de este ingreso ya no existe.</FooterHint>

  return (
    <div className="form">
      {!prefill?.income_tx_id && (
        <SelectField
          label="Ingreso"
          value={tx.uuid}
          onChange={(value) => { setTxId(value); setRule(null) }}
          options={candidates.map((candidate) => ({ value: candidate.uuid, label: incomeLabel(candidate, data) }))}
        />
      )}
      <SelectField
        label="Regla"
        value={activeRule}
        onChange={(value) => setRule(value as IncomeRule)}
        options={[
          { value: 'first', label: 'Primer ingreso · sobrante a Emergencia' },
          { value: 'second', label: 'Segundo ingreso · Retiro y Viajes' },
        ]}
      />
      {prefill?.income_tx_id && <FieldNote>{`Ingreso guardado: ${incomeLabel(tx, data)}.`}</FieldNote>}
      <RuleBody key={`${tx.uuid}-${activeRule}`} data={data} tx={tx} account={account} rule={activeRule} onDone={onDone} />
    </div>
  )
}

interface Line {
  key: string
  bucket: SavingsBucket | undefined
  label: string
  suggested: number
  reason: string
  systemKey?: string | null
}

function RuleBody({ data, tx, account, rule, onDone }: { data: MoneyData; tx: Transaction; account: Account; rule: IncomeRule; onDone: () => void }) {
  const [actual, setActual] = useState(moneyInput(account.current_balance))
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const source = RULE_SOURCE[rule]
  const applied = ruleMoves(tx.uuid, data.bucketMoves).filter((move) => move.source === source)

  if (applied.length > 0) {
    return (
      <>
        <div className="stat-list">
          {applied.map((move) => (
            <Row key={move.uuid} label={data.buckets.find((b) => b.uuid === move.bucket_id)?.name ?? 'Apartado'} value={move.amount} />
          ))}
        </div>
        <FooterHint>{`Ya aplicaste la ${BUCKET_SOURCE_LABEL[source].toLowerCase()} a este ingreso.`}</FooterHint>
        <div className="verb-row">
          <button type="button" className="verb-button verb-primary" onClick={onDone}>
            <span className="key-glyph">A</span>
            Listo
          </button>
        </div>
      </>
    )
  }

  const now = new Date()
  const snapshot = moneySnapshot(data, now)
  const breakdown = snapshot.breakdown
  const actualValue = parseMoney(actual)
  const gap = actualValue === null ? 0 : roundMoney(actualValue - account.current_balance)
  const liquidGap = isLiquid(account) ? gap : 0
  const liquid = roundMoney(breakdown.bank + breakdown.cash + breakdown.unassigned + liquidGap)
  const available = roundMoney(breakdown.total + liquidGap)
  const rules = effectiveRules(data.savingsRules, data.buckets, data.settings)
  const unpaid = unpaidBeforeIncome(snapshot.commitments, invoiceCommitments(data.recurring, data.transactions, now, data.overrides), tx.date)
  const first = planFirstIncome({ liquid, income: tx.amount, reserved: breakdown.bucketsInLiquid, cardReserve: breakdown.ccReserve, unpaid })
  const priorIncome =
    rule === 'second' ? cyclePriorIncomeAmount(tx, data.transactions, data.categories, data.recurring, data.overrides) : 0
  const date = formatDate(isoToDate(tx.date))
  const suggestions = suggestRuleMoves({
    slot: rule,
    income: tx.amount,
    priorIncome,
    rules,
    buckets: data.buckets,
    remainder: first.suggested,
    dateLabel: date,
  })
  const lines: Line[] = suggestions.map((row) => ({
    key: row.rule.system_key ?? row.rule.uuid,
    bucket: row.bucket,
    label: row.bucket?.name ?? row.rule.name,
    suggested: row.amount,
    reason: row.reason,
    systemKey: row.rule.system_key ?? null,
  }))
  const systemLines = lines.filter((line) => line.systemKey)
  const customLines = lines.filter((line) => !line.systemKey)
  const retirementRule = systemRule(rules, 'retirement')
  const travelRule = systemRule(rules, 'travel')
  const value = (line: Line) => (amounts[line.key] !== undefined ? parseMoney(amounts[line.key] || '0') : line.suggested)
  const text = (line: Line) => amounts[line.key] ?? moneyInput(line.suggested)
  const setAmount = (line: Line) => (next: string) => {
    setAmounts((current) => ({ ...current, [line.key]: next }))
    setError(null)
  }
  const field = (line: Line) => <AmountField key={line.key} label={`A ${line.label} (MXN)`} value={text(line)} onChange={setAmount(line)} />

  // A line leaves Disponible real when it reserves in bank or cash, or when it transfers to a savings account.
  const transferTo = (line: Line) => (line.bucket ? ruleTransferTarget(line.bucket, account, data.accounts) : undefined)
  const leavesLiquid = (line: Line) => Boolean(line.bucket && (isHeldInLiquid(line.bucket, data.accounts) || transferTo(line)))
  const liquidTotal = roundMoney(lines.reduce((sum, line) => sum + (leavesLiquid(line) ? value(line) ?? 0 : 0), 0))
  const transfers = lines.filter((line) => transferTo(line) && (value(line) ?? 0) > 0)
  const after = roundMoney(available - liquidTotal)
  const short = rule === 'second' || customLines.length > 0 ? roundMoney(Math.max(0, liquidTotal - Math.max(0, available))) : 0
  const noRemainder = rule === 'first' && first.suggested === 0
  const nothingToMove = noRemainder && customLines.length === 0
  const submitLabel = nothingToMove ? (gap !== 0 ? 'Guardar saldo' : 'Listo') : short > 0 ? 'Apartar de todos modos' : 'Apartar'

  function fit() {
    const fitted = fitInOrder(lines.map((line) => value(line) ?? 0), available)
    setAmounts(Object.fromEntries(lines.map((line, index) => [line.key, moneyInput(fitted[index])])))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (actualValue === null) return setError('Escribe el saldo real de la cuenta.')
    if (lines.some((line) => value(line) === null || (value(line) ?? 0) < 0)) return setError('Revisa los montos.')
    if (nothingToMove && gap === 0) return onDone()
    const moves: RuleMove[] = lines.flatMap((line) =>
      line.bucket && !(noRemainder && line.systemKey === 'emergency')
        ? [{ bucket: line.bucket, amount: value(line) ?? 0, reason: line.reason }]
        : [],
    )
    setSaving(true)
    try {
      await applyIncomeRule({
        source,
        incomeTxId: tx.uuid,
        incomeAccount: account,
        accounts: data.accounts,
        reconcile: gap !== 0 ? { account, actual: actualValue } : null,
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
      <AmountField label={`Saldo real en ${account.name} ahora (MXN)`} value={actual} onChange={(v) => { setActual(v); setError(null) }} autoFocus />
      {gap !== 0 && (
        <>
          <Row label="Diferencia con lo calculado" value={gap} tone="amber" />
          <FieldNote>La diferencia se guarda como ajuste de saldo al confirmar.</FieldNote>
        </>
      )}

      {rule === 'first' ? (
        <>
          <div className="stat-list">
            <Row label="Banco y efectivo" value={first.liquid} />
            <Row label="− Este ingreso" value={first.income} />
            <Row label="− Ya apartado" value={first.reserved} />
            <Row label="− Deuda TDC" value={first.cardReserve} />
            {unpaid > 0 && <Row label="− Pagos pendientes y facturas" value={unpaid} />}
            <Row label="= Sobrante del ingreso anterior" value={first.remainder} strong />
          </div>
          {noRemainder ? (
            <FooterHint>
              {customLines.length > 0
                ? 'No quedó sobrante del ingreso anterior, así que esta vez no va nada a Emergencia.'
                : 'No quedó sobrante del ingreso anterior, así que esta vez la regla no aplica.'}
            </FooterHint>
          ) : (
            systemLines.map(field)
          )}
        </>
      ) : (
        <>
          <div className="field-row">{systemLines.map(field)}</div>
          <FieldNote>
            {retirementRule?.action.type === 'percent'
              ? `Sugerido: ${Math.round(retirementRule.action.pct * 1000) / 10}% (${PERCENT_BASE_LABEL[retirementRule.action.base].toLowerCase()}${
                  retirementRule.action.base === 'cycle_total' ? ` · ${money(priorIncome)} + ${money(tx.amount)}` : ` · ${money(tx.amount)}`
                }) a Retiro`
              : 'Sugerido a Retiro'}
            {travelRule?.action.type === 'fixed_capped' || travelRule?.action.type === 'fixed'
              ? ` y hasta ${money(travelRule.action.amount)} a Viajes.`
              : '.'}
            {' Lo cambias en Ahorro → cada apartado.'}
          </FieldNote>
        </>
      )}

      {customLines.length > 0 && (
        <>
          {customLines.map(field)}
          <FieldNote>Montos sugeridos en cada apartado. Los cambias en Ahorro.</FieldNote>
        </>
      )}

      {!nothingToMove && (
        <div className="stat-list">
          <Row label="Disponible real con este saldo" value={available} />
          <Row label="− Lo que apartas" value={liquidTotal} />
          <Row label="= Disponible real después" value={after} strong tone={after < 0 ? 'heat' : undefined} />
        </div>
      )}
      {transfers.length > 0 && (
        <FieldNote>
          {`Al apartar se transfiere de ${account.name}: ${transfers
            .map((line) => `${money(value(line) ?? 0)} a ${transferTo(line)!.name} (${line.label})`)
            .join(', ')}. Eliminar esa transferencia regresa lo apartado.`}
        </FieldNote>
      )}

      {short > 0 && (
        <>
          <Row label="No alcanza por" value={short} tone="amber" />
          <FieldNote>Tus pagos antes del próximo ingreso ya están descontados. Puedes bajar los montos, omitir la regla o apartar de todos modos.</FieldNote>
          <div className="verb-row">
            <button type="button" className="verb-button" onClick={fit}>
              <span className="key-glyph">Y</span>
              Ajustar a lo que alcanza
            </button>
          </div>
        </>
      )}

      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel={submitLabel} saving={saving} onCancel={nothingToMove && gap === 0 ? undefined : onDone} cancelLabel="Omitir" />
    </form>
  )
}