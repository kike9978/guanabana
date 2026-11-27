import type { AddPrefill, AddType } from '../../app/navigation'
import { FooterHint, Panel } from '../../components/hud'
import { type MoneyData } from '../../db/useMoneyData'
import { isoToDate } from '../../lib/dates'
import { incomeRank, isRuleIncome, RULE_LABEL, ruleApplied, ruleMoves } from '../../lib/incomeRules'
import { formatDate } from '../../lib/format'
import { roundMoney } from '../../lib/money'
import { money, RULES_WINDOW_DAYS } from './shared'

export function RulesPanel({ data, onAdd }: { data: MoneyData; onAdd: (type: AddType, prefill?: AddPrefill) => void }) {
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - RULES_WINDOW_DAYS)
  const incomes = data.transactions
    .filter((tx) => isRuleIncome(tx, data.categories, data.recurring) && isoToDate(tx.date) >= cutoff)
    .sort((a, b) => b.date.localeCompare(a.date))

  return (
    <Panel
      title="Reglas de ingreso"
      aside={
        <button type="button" className="panel-verb" onClick={() => onAdd('savings_rule')}>
          Aplicar regla
        </button>
      }
    >
      {incomes.length === 0 ? (
        <FooterHint>Cuando registres tu ingreso principal, aquí ves qué regla le toca y si ya la aplicaste.</FooterHint>
      ) : (
        <div className="roster-fit">
        <table className="roster roster-stack">
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              <th scope="col">Regla</th>
              <th scope="col" className="num">Apartado</th>
              <th scope="col" />
            </tr>
          </thead>
          <tbody>
            {incomes.map((tx) => {
              const rule = incomeRank(tx, data.recurring)
              const moves = ruleMoves(tx.uuid, data.bucketMoves)
              const applied = ruleApplied(tx.uuid, rule, data.bucketMoves)
              const moved = roundMoney(moves.reduce((sum, move) => sum + move.amount, 0))
              return (
                <tr key={tx.uuid}>
                  <td className="mono dim" data-label="Fecha">{formatDate(isoToDate(tx.date))}</td>
                  <td className="roster-title">
                    {rule ? RULE_LABEL[rule] : 'Elige la regla'}
                    <span className="row-sub">{`Ingreso ${money(tx.amount)}`}</span>
                  </td>
                  <td className={`num mono${moved > 0 ? ' text-cyan' : ' dim'}`} data-label="Apartado">{moves.length > 0 ? money(moved) : 'Sin aplicar'}</td>
                  <td className="row-actions">
                    {!applied && (
                      <button type="button" className="panel-verb" onClick={() => onAdd('savings_rule', { income_tx_id: tx.uuid, ...(rule ? { rule } : {}) })}>
                        Aplicar
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
      )}
    </Panel>
  )
}
