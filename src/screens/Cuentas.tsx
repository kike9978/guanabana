import { useState } from 'react'
import { useDossierSheet } from '../components/mobile'
import { FooterHint, Panel } from '../components/hud'
import { StageHeader } from '../components/StageHeader'
import { ACCOUNT_TYPE_LABEL, STRATEGY_LABEL } from '../db/accounts'
import { useMoneyData } from '../db/useMoneyData'
import { formatDate, formatMoney } from '../lib/format'
import { roundMoney } from '../lib/money'
import { msiPendingByCard } from '../lib/msi'
import { nextPayments } from '../lib/statement'
import { AccountForm, CardForm } from './cuentas/AccountForms'
import { Dossier } from './cuentas/Dossier'
import { money, type Selection } from './cuentas/shared'

export function Cuentas() {
  const data = useMoneyData()
  const [adding, setAdding] = useState<'account' | 'card' | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const dossierRef = useDossierSheet(selection ? `${selection.kind}-${selection.uuid}` : null, () => setSelection(null))
  if (!data.loaded) return null

  const accounts = data.accounts
    .filter((a) => !a.archived)
    .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
  const cards = data.cards.filter((c) => !c.archived)
  const msiPending = msiPendingByCard(data.transactions, cards, new Date())
  const payments = nextPayments(cards, data.transactions, new Date())
  const splitsPayment = cards.some((card) => card.payment_strategy !== 'full')
  const archived: { selection: Selection; name: string; label: string; balance: number }[] = [
    ...data.accounts
      .filter((a) => a.archived)
      .map((a) => ({ selection: { kind: 'account', uuid: a.uuid } as Selection, name: a.name, label: ACCOUNT_TYPE_LABEL[a.type], balance: a.current_balance })),
    ...data.cards
      .filter((c) => c.archived)
      .map((c) => ({ selection: { kind: 'card', uuid: c.uuid } as Selection, name: c.name, label: 'TDC', balance: c.current_balance })),
  ]
  const bank = accounts.filter((a) => a.type === 'checking').reduce((sum, a) => sum + a.current_balance, 0)
  const isSelected = (kind: Selection['kind'], uuid: string) => selection?.kind === kind && selection.uuid === uuid
  const toggle = (next: Selection) => setSelection(isSelected(next.kind, next.uuid) ? null : next)

  return (
    <div className={`stage-grid${selection ? '' : ' stage-grid--single'}`}>
      <div className="stage-main">
        <StageHeader title="Cuentas y tarjetas" />

        <Panel
          title="Cuentas"
          aside={
            adding !== 'account' && (
              <button type="button" className="panel-verb" onClick={() => setAdding('account')}>
                + Nueva cuenta
              </button>
            )
          }
        >
          {adding === 'account' && <AccountForm data={data} onDone={() => setAdding(null)} />}
          {accounts.length === 0 ? (
            <FooterHint>Aún no hay cuentas.</FooterHint>
          ) : (
            <table className="roster">
              <thead>
                <tr>
                  <th scope="col">Nombre</th>
                  <th scope="col">Tipo</th>
                  <th scope="col" className="num">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => (
                  <tr
                    key={account.uuid}
                    className="roster-row"
                    tabIndex={0}
                    aria-selected={isSelected('account', account.uuid)}
                    onClick={() => toggle({ kind: 'account', uuid: account.uuid })}
                  >
                    <td>{account.name}</td>
                    <td className="dim">{ACCOUNT_TYPE_LABEL[account.type]}</td>
                    <td className="num mono">{formatMoney(account.current_balance, account.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel
          title="Tarjetas de crédito"
          aside={
            adding !== 'card' && (
              <button type="button" className="panel-verb" onClick={() => setAdding('card')}>
                + Nueva tarjeta
              </button>
            )
          }
        >
          {adding === 'card' && <CardForm onDone={() => setAdding(null)} />}
          {cards.length === 0 ? (
            <FooterHint>Aún no hay tarjetas.</FooterHint>
          ) : (
            <div className="roster-fit">
              <div className="card-roster-head" aria-hidden="true">
                <span>Tarjeta</span>
                <span className="num">Deuda</span>
                <span className="num">Crédito disp.</span>
                <span>Pago</span>
                <span className="num">Banco tras pago</span>
              </div>
              <ul className="card-roster">
                {cards.map((card) => {
                  const payment = payments[card.uuid]
                  const after = roundMoney(bank - payment.amount)
                  const selected = isSelected('card', card.uuid)
                  return (
                    <li key={card.uuid}>
                      <button
                        type="button"
                        className="roster-row card-roster-row"
                        aria-pressed={selected}
                        onClick={() => toggle({ kind: 'card', uuid: card.uuid })}
                      >
                        <span data-field="name">
                          <span className="card-name">{card.name}</span>
                          <span className="row-sub">
                            Corte día {card.statement_day} · {STRATEGY_LABEL[card.payment_strategy]}
                            {msiPending[card.uuid] ? ` · ${money(msiPending[card.uuid])} a meses` : ''}
                            {card.payment_strategy !== 'full' && payment.rest > 0 ? ` · ${money(payment.rest)} al siguiente corte` : ''}
                          </span>
                        </span>
                        <span data-field="debt" className="num mono">
                          <span className="cell-label">Deuda</span>
                          {money(card.current_balance)}
                        </span>
                        <span data-field="credit" className="num mono">
                          <span className="cell-label">Crédito disp.</span>
                          {money(card.limit - card.current_balance)}
                        </span>
                        <span data-field="due" className="mono">
                          <span className="cell-label">Pago</span>
                          {formatDate(payment.due)}
                        </span>
                        <span data-field="after" className={`num mono${after < 0 ? ' text-heat' : ''}`}>
                          <span className="cell-label">Banco tras pago</span>
                          {money(after)}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {cards.length > 0 && (
            <FooterHint>
              {Object.keys(msiPending).length > 0
                ? 'Banco tras pago: cuánto queda en tu banco si pagas el total, sin las mensualidades que aún no llegan.'
                : 'Banco tras pago: cuánto queda en tu banco si pagas el total.'}
              {splitsPayment ? ' Con saldo al corte o pago mínimo, si pagas lo que vence.' : ''}
            </FooterHint>
          )}
        </Panel>

        {archived.length > 0 && (
          <Panel title="Archivadas">
            <table className="roster">
              <tbody>
                {archived.map((row) => (
                  <tr
                    key={row.selection.uuid}
                    className="roster-row dim"
                    tabIndex={0}
                    aria-selected={isSelected(row.selection.kind, row.selection.uuid)}
                    onClick={() => toggle(row.selection)}
                  >
                    <td>{row.name}</td>
                    <td className="dim">{row.label}</td>
                    <td className={`num mono${row.balance !== 0 ? ' text-amber' : ''}`}>{money(row.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </div>

      {selection && (
        <aside ref={dossierRef} className="dossier dossier-sheet" tabIndex={-1} aria-label="Detalle">
          <Dossier key={`${selection.kind}-${selection.uuid}`} data={data} selection={selection} onClose={() => setSelection(null)} />
        </aside>
      )}
    </div>
  )
}
