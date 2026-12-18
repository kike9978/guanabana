import { useState } from 'react'
import { FieldError, FieldNote } from '../../components/fields'
import { FooterHint, Panel, StatBar } from '../../components/hud'
import { BUCKET_SOURCE_LABEL, isSystemBucket, setBucketArchived, swapBucketOrder, undoOpeningWithdrawal } from '../../db/buckets'
import type { SavingsBucket } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { bucketBalance, bucketHistory, homeAccount, openingBalance, reservedBalance, setAsideThisCycle, targetPace, unassignedIn } from '../../lib/buckets'
import { isoToDate } from '../../lib/dates'
import { formatAmount, formatDate, formatMoney } from '../../lib/format'
import { roundMoney } from '../../lib/money'
import { actionSummary, rulesForBucket, triggerSummary } from '../../lib/savingsRules'
import { BucketForm } from './BucketForm'
import { MoveForm } from './MoveForm'
import { DepositForm, FijarForm, FijarInAccountForm, RecognizeForm, ReleaseForm } from './ReserveForms'
import { TransferForm } from './TransferForm'
import { type Mode, money } from './shared'

export function BucketDossier({ bucket, data, onClose }: { bucket: SavingsBucket; data: MoneyData; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>('view')
  const [error, setError] = useState<string | null>(null)
  const balance = bucketBalance(bucket, data.bucketMoves)
  const reserved = reservedBalance(bucket, data.bucketMoves)
  const opening = openingBalance(bucket, data.bucketMoves)
  const history = bucketHistory(bucket, data.bucketMoves)
  const reversed = new Set(data.bucketMoves.flatMap((move) => (move.reverses_id ? [move.reverses_id] : [])))
  const account = data.accounts.find((a) => a.uuid === bucket.account_id)
  const home = homeAccount(bucket, data.accounts)
  const homeUnassigned = home ? unassignedIn(home, data.buckets, data.bucketMoves) : 0
  const pace = targetPace(bucket, balance, data.recurring, new Date())
  const cycleSetAside = setAsideThisCycle(bucket, data.bucketMoves, data.recurring, new Date())
  const required = cycleSetAside.required
  const custom = !isSystemBucket(bucket)
  const customs = data.buckets.filter((b) => !isSystemBucket(b) && !b.archived)
  const position = customs.findIndex((b) => b.uuid === bucket.uuid)
  const hasOthers = data.buckets.some((b) => b.uuid !== bucket.uuid && !b.archived)
  const done = () => setMode('view')

  async function run(action: () => Promise<void>) {
    setError(null)
    try {
      await action()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
    }
  }

  return (
    <Panel
      title={bucket.name}
      className="bucket-dossier"
      aside={
        <span className="panel-verbs">
          {custom && position > 0 && (
            <button type="button" className="panel-verb" aria-label="Mover antes" onClick={() => run(() => swapBucketOrder(bucket, customs[position - 1]))}>
              ‹
            </button>
          )}
          {custom && position >= 0 && position < customs.length - 1 && (
            <button type="button" className="panel-verb" aria-label="Mover después" onClick={() => run(() => swapBucketOrder(bucket, customs[position + 1]))}>
              ›
            </button>
          )}
          <button type="button" className="panel-verb" onClick={onClose}>
            Cerrar
          </button>
        </span>
      }
    >
      <p className="hero-figure">
        {formatAmount(balance)}
        <span className="hero-currency">MXN</span>
      </p>
      <div className="stat-list">
        {bucket.target !== null && bucket.target > 0 && (
          <StatBar label={`Meta ${money(bucket.target)}`} value={`${Math.round((balance / bucket.target) * 100)}%`} ratio={balance / bucket.target} />
        )}
        {pace && bucket.target_date && (
          <div className="readout">
            <span className="dim">
              {pace.remaining === 0
                ? 'Meta cumplida'
                : pace.overdue
                  ? `La fecha ya pasó · faltan`
                  : `Por ingreso hasta el ${formatDate(isoToDate(bucket.target_date))} (${pace.events})`}
            </span>
            <span className={`mono${pace.overdue ? ' text-amber' : ''}`}>{money(pace.overdue ? pace.remaining : pace.perIncome ?? 0)}</span>
          </div>
        )}
        {pace && pace.remaining > 0 && required !== null && (
          <>
            <table className="roster requirements">
              <thead>
                <tr>
                  <th scope="col" className="wrap">Ingreso del {formatDate(cycleSetAside.since)}</th>
                  <th scope="col" className="num">Requerido</th>
                  <th scope="col" className="num">Apartado</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="dim wrap">Al ritmo de la meta</td>
                  <td className="num mono">{money(required)}</td>
                  <td className={`num mono${cycleSetAside.amount < required ? ' text-amber' : ''}`}>{money(cycleSetAside.amount)}</td>
                </tr>
              </tbody>
            </table>
            <FieldNote>
              {cycleSetAside.amount >= required
                ? 'Este ingreso ya apartó lo del ritmo.'
                : `A este ingreso le faltan ${money(roundMoney(required - cycleSetAside.amount))} para ir al ritmo. Lo que no apartes se reparte en los ingresos que quedan.`}
            </FieldNote>
          </>
        )}
        {opening > 0 && !home && (
          <>
            <div className="readout">
              <span className="dim">Reservado de tus cuentas</span>
              <span className="mono">{money(reserved)}</span>
            </div>
            <div className="readout">
              <span className="dim">Saldo ya apartado · no está en tus cuentas</span>
              <span className="mono">{money(opening)}</span>
            </div>
          </>
        )}
        <div className="readout">
          <span className="dim">Dónde está</span>
          <span>{account ? account.name : 'Banco o efectivo'}</span>
        </div>
        {home && homeUnassigned !== 0 && (
          <div className="readout">
            <span className="dim">{homeUnassigned > 0 ? `Sin apartar en ${home.name}` : `Tus apartados pasan el saldo de ${home.name}`}</span>
            <span className={`mono${homeUnassigned < 0 ? ' text-amber' : ''}`}>{money(Math.abs(homeUnassigned))}</span>
          </div>
        )}
        {rulesForBucket(data.savingsRules, bucket.uuid).map((rule) => {
          const detail =
            rule.action.type === 'fixed' || rule.action.type === 'fixed_capped'
              ? formatMoney(rule.action.amount, 'MXN')
              : actionSummary(rule.action)
          return (
            <div className="readout" key={rule.uuid}>
              <span className="dim">
                {rule.enabled ? `Regla · ${triggerSummary(rule.trigger)}` : `Regla apagada · ${triggerSummary(rule.trigger)}`}
              </span>
              <span className="mono">{detail}</span>
            </div>
          )
        })}
      </div>

      {mode === 'add' && (home ? <DepositForm bucket={bucket} home={home} data={data} onDone={done} /> : <MoveForm bucket={bucket} data={data} direction={1} onDone={done} />)}
      {mode === 'withdraw' && (home ? <ReleaseForm bucket={bucket} home={home} data={data} onDone={done} /> : <MoveForm bucket={bucket} data={data} direction={-1} onDone={done} />)}
      {mode === 'transfer' && <TransferForm bucket={bucket} data={data} onDone={done} />}
      {mode === 'setup' && <BucketForm bucket={bucket} data={data} onDone={done} />}
      {mode === 'fijar' && (home ? <FijarInAccountForm bucket={bucket} home={home} data={data} onDone={done} /> : <FijarForm bucket={bucket} data={data} onDone={done} />)}
      {mode === 'recognize' && <RecognizeForm bucket={bucket} data={data} onDone={done} />}
      {mode === 'view' && (
        <div className="verb-row">
          <button type="button" className="verb-button verb-primary" onClick={() => setMode('add')}>
            <span className="key-glyph">A</span>
            {home ? 'Depositar' : 'Apartar'}
          </button>
          {balance > 0 && (
            <button type="button" className="verb-button" onClick={() => setMode('withdraw')}>
              <span className="key-glyph">R</span>
              Retirar
            </button>
          )}
          <button type="button" className="verb-button" onClick={() => setMode('fijar')}>
            <span className="key-glyph">F</span>
            Fijar saldo
          </button>
          {opening > 0 && !home && (
            <button type="button" className="verb-button" onClick={() => setMode('recognize')}>
              <span className="key-glyph">Y</span>
              Ya está en mi banco
            </button>
          )}
          {reserved > 0 && hasOthers && (
            <button type="button" className="verb-button" onClick={() => setMode('transfer')}>
              <span className="key-glyph">T</span>
              Mover
            </button>
          )}
          <button type="button" className="verb-button" onClick={() => setMode('setup')}>
            <span className="key-glyph">E</span>
            Editar
          </button>
          {custom && balance === 0 && (
            <button type="button" className="verb-button" onClick={() => run(async () => { await setBucketArchived(bucket, true); onClose() })}>
              <span className="key-glyph">X</span>
              Archivar
            </button>
          )}
        </div>
      )}
      {mode === 'view' && home && homeUnassigned < 0 && (
        <FieldNote>{`Tus apartados en ${home.name} suman ${money(-homeUnassigned)} más que su saldo. Ajústalo en Cuentas → ${home.name}.`}</FieldNote>
      )}
      {mode === 'view' && custom && balance !== 0 && <FieldNote>Para archivarlo, retira o mueve su saldo primero.</FieldNote>}
      {error && <FieldError>{error}</FieldError>}

      {history.length === 0 ? (
        <FooterHint>Sin movimientos todavía.</FooterHint>
      ) : (
        <table className="roster">
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              <th scope="col">Motivo</th>
              <th scope="col" className="num">Monto</th>
            </tr>
          </thead>
          <tbody>
            {history.map((move) => (
              <tr key={move.uuid}>
                <td className="mono dim">{formatDate(isoToDate(move.date))}</td>
                <td className="wrap">
                  {move.reason}
                  <span className="row-sub">{BUCKET_SOURCE_LABEL[move.source]}</span>
                  {move.source === 'opening' && move.amount < 0 && !move.reverses_id && !reversed.has(move.uuid) && (
                    <button type="button" className="panel-verb" onClick={() => run(() => undoOpeningWithdrawal(move))}>
                      Deshacer
                    </button>
                  )}
                </td>
                <td className={`num mono${move.amount > 0 ? ' text-cyan' : ''}`}>{money(move.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  )
}
