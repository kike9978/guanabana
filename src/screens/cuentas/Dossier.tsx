import { useState } from 'react'
import { FieldError, FieldNote } from '../../components/fields'
import { FooterHint, Panel, StatBar } from '../../components/hud'
import { ACCOUNT_TYPE_LABEL, STRATEGY_LABEL, canArchive, isLiquid, setAccountArchived, setCardArchived } from '../../db/accounts'
import type { MoneyData } from '../../db/useMoneyData'
import { bucketsInAccount, derivesBalance, unassignedIn } from '../../lib/buckets'
import { formatDate, formatMoney } from '../../lib/format'
import { categoryLabel } from '../../lib/categories'
import { isoToDate } from '../../lib/dates'
import { msiPendingByCard, msiPlans, msiPostedCount, msiPurchase, msiSchedule, payableBalance } from '../../lib/msi'
import { nextPayment, paymentLabel } from '../../lib/statement'
import { AccountForm, CardForm } from './AccountForms'
import { CoverForm } from './CoverForm'
import { ReconcileForm } from './ReconcileForm'
import { type DossierMode, money, type Selection } from './shared'

export function Dossier({ data, selection, onClose }: { data: MoneyData; selection: Selection; onClose: () => void }) {
  const [mode, setMode] = useState<DossierMode>('view')
  const [error, setError] = useState<string | null>(null)
  const account = selection.kind === 'account' ? data.accounts.find((a) => a.uuid === selection.uuid) : undefined
  const card = selection.kind === 'card' ? data.cards.find((c) => c.uuid === selection.uuid) : undefined
  const record = account ?? card
  if (!record) return null

  const isOpening = account?.type === 'unassigned'
  const isSavings = account !== undefined && !isLiquid(account)
  const held = account && isSavings ? bucketsInAccount(account.uuid, data.buckets, data.bucketMoves) : []
  const derived = account !== undefined && derivesBalance(account, data.buckets)
  const unassigned = account && held.length > 0 && !derived ? unassignedIn(account, data.buckets, data.bucketMoves) : 0
  const scale = Math.max(1, account?.current_balance ?? 0, ...held.map((row) => row.balance))
  const movements = data.transactions.filter((tx) =>
    card ? tx.cc_id === card.uuid : tx.account_id === record.uuid || tx.to_account_id === record.uuid,
  ).length
  const lastAdjustment = data.transactions
    .filter((tx) => tx.type === 'adjustment' && (card ? tx.cc_id === card.uuid : tx.account_id === record.uuid))
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  const now = new Date()
  const msiPending = card ? (msiPendingByCard(data.transactions, [card], now)[card.uuid] ?? 0) : 0
  const payment = card ? nextPayment(card, data.transactions, now) : null
  const msiRows = card
    ? msiPlans(data.transactions, card)
        .map((tx) => {
          const charges = msiSchedule(msiPurchase(tx), card.statement_day)
          const posted = msiPostedCount(charges, now)
          return { tx, charges, posted, concept: categoryLabel(tx.category_id, data.categories) ?? (tx.notes || 'Compra') }
        })
        .filter((row) => row.posted < row.charges.length)
        .sort((a, b) => a.tx.date.localeCompare(b.tx.date))
    : []

  async function toggleArchive() {
    if (!record) return
    if (!record.archived && held.length > 0) {
      return setError('Hay apartados en esta cuenta. Cambia su Dónde está en Ahorro antes de archivarla.')
    }
    if (!record.archived && !canArchive(record)) {
      return setError(card ? 'Liquida la deuda o ajústala a 0 antes de archivar.' : 'Deja el saldo en 0 antes de archivar: transfiérelo o ajústalo.')
    }
    try {
      if (account) await setAccountArchived(account, !account.archived)
      if (card) await setCardArchived(card, !card.archived)
      onClose()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
    }
  }

  return (
    <Panel
      title={record.name}
      aside={
        <button type="button" className="panel-verb" onClick={onClose}>
          Cerrar
        </button>
      }
    >
      {mode === 'edit' && account && <AccountForm account={account} data={data} onDone={() => setMode('view')} />}
      {mode === 'edit' && card && <CardForm card={card} onDone={() => setMode('view')} />}
      {mode === 'reconcile' && <ReconcileForm data={data} target={selection} onDone={() => setMode('view')} />}
      {mode === 'cover' && account && <CoverForm data={data} account={account} onDone={() => setMode('view')} />}
      {mode === 'view' && (
        <>
          <div className="stat-list">
            <div className="readout">
              <span className="dim">{card ? 'Deuda' : derived ? 'Saldo · suma de sus apartados' : 'Saldo'}</span>
              <span className="mono">
                {account ? formatMoney(account.current_balance, account.currency) : money(record.current_balance)}
              </span>
            </div>
            {account && account.currency !== 'MXN' && (
              <div className="readout">
                <span className="dim">Moneda</span>
                <span className="mono">{account.currency}</span>
              </div>
            )}
            {card && msiPending > 0 && (
              <>
                <div className="readout">
                  <span className="dim">A meses por cobrar</span>
                  <span className="mono">{money(msiPending)}</span>
                </div>
                <div className="readout">
                  <span className="dim">Pago sin meses por cobrar</span>
                  <span className="mono">{money(payableBalance(card, { [card.uuid]: msiPending }))}</span>
                </div>
              </>
            )}
            {payment && card && card.payment_strategy !== 'full' && payment.amount + payment.rest > 0 && (
              <>
                {card.payment_strategy === 'minimum' && payment.minimum !== null && (
                  <div className="readout">
                    <span className="dim">Saldo al corte</span>
                    <span className="mono">{money(payment.statement)}</span>
                  </div>
                )}
                <div className="readout">
                  <span className="dim">{`Próximo pago (${paymentLabel(card, payment)}) · ${formatDate(payment.due)}`}</span>
                  <span className="mono">{money(payment.amount)}</span>
                </div>
                {payment.rest > 0 && (
                  <div className="readout">
                    <span className="dim">Pasa al siguiente corte</span>
                    <span className="mono">{money(payment.rest)}</span>
                  </div>
                )}
              </>
            )}
            <div className="readout">
              <span className="dim">Tipo</span>
              <span>{account ? ACCOUNT_TYPE_LABEL[account.type] : `TDC · ${STRATEGY_LABEL[card!.payment_strategy]}`}</span>
            </div>
            <div className="readout">
              <span className="dim">Movimientos</span>
              <span className="mono">{movements}</span>
            </div>
            <div className="readout">
              <span className="dim">Último ajuste</span>
              <span className="mono">{lastAdjustment ? formatDate(isoToDate(lastAdjustment.date)) : '—'}</span>
            </div>
          </div>
          {held.length > 0 && (
            <div className="stat-list">
              {held.map((row) => (
                <StatBar key={row.bucket.uuid} label={row.bucket.name} value={money(row.balance)} ratio={row.balance / scale} />
              ))}
              {!derived && <StatBar label="Sin apartar" value={money(unassigned)} ratio={unassigned / scale} tone={unassigned < 0 ? 'tight' : 'safe'} />}
            </div>
          )}
          {unassigned < 0 && account && (
            <>
              <FieldNote>{`Tus apartados suman ${money(-unassigned)} más que el saldo de ${account.name}.`}</FieldNote>
              <div className="verb-row">
                <button type="button" className="verb-button" onClick={() => setMode('cover')}>
                  {`Ajustar ${account.name} a tus apartados`}
                </button>
              </div>
            </>
          )}
          {msiRows.length > 0 && (
            <div className="roster-fit">
            <table className="roster roster-stack">
              <thead>
                <tr>
                  <th scope="col">Meses sin intereses</th>
                  <th scope="col" className="num">Mensualidad</th>
                  <th scope="col">Última</th>
                </tr>
              </thead>
              <tbody>
                {msiRows.map((row) => (
                  <tr key={row.tx.uuid}>
                    <td className="roster-title">
                      {row.concept}
                      <span className="row-sub">{`${row.posted} de ${row.charges.length} · ${money(row.tx.amount)}`}</span>
                    </td>
                    <td className="num mono" data-label="Mensualidad">{money(row.charges[0].amount)}</td>
                    <td className="mono dim" data-label="Última">{formatDate(row.charges[row.charges.length - 1].date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          <div className="verb-row">
            {!record.archived && !derived && (
              <button type="button" className="verb-button verb-primary" onClick={() => setMode('reconcile')}>
                <span className="key-glyph">A</span>
                {isSavings ? 'Actualizar saldo' : 'Ajustar saldo'}
              </button>
            )}
            {!record.archived && !isOpening && (
              <button type="button" className="verb-button" onClick={() => setMode('edit')}>
                <span className="key-glyph">E</span>
                Editar
              </button>
            )}
            {!isOpening && (
              <button type="button" className="verb-button" onClick={toggleArchive}>
                <span className="key-glyph">X</span>
                {record.archived ? 'Restaurar' : 'Archivar'}
              </button>
            )}
          </div>
          {error && <FieldError>{error}</FieldError>}
          <FooterHint>
            {record.archived
              ? 'Archivada: no aparece al registrar, pero su historial se queda.'
              : isOpening
                ? 'El saldo sin origen se ajusta desde Inicio o se transfiere a una cuenta.'
                : derived
                  ? 'El saldo es la suma de sus apartados. Para rendimientos o un saldo distinto, usa Fijar saldo en cada apartado, en Ahorro.'
                  : isSavings
                  ? 'Actualiza el saldo cuando veas tu estado de cuenta. Los rendimientos se reparten en tus apartados.'
                  : 'Ajusta cuando tu banco o tu cartera no coincida con la app.'}
          </FooterHint>
        </>
      )}
    </Panel>
  )
}
