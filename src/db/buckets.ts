import { fijarInAccountSplit, ruleTransferTarget } from '../lib/buckets'
import { todayIso } from '../lib/dates'
import { roundMoney } from '../lib/money'
import { newRecord, putMany, writeAcross } from './db'
import { draftTransaction, recordManyWithBucketMoves, recordWithBucketMoves, type LedgerBatch } from './ledger'
import type { Account, BucketMove, BucketMoveSource, SavingsBucket, Settings, Transaction } from './types'

export const BUCKET_SOURCE_LABEL: Record<BucketMoveSource, string> = {
  manual: 'Manual',
  first_income: 'Regla del primer ingreso',
  second_income: 'Regla del segundo ingreso',
  bucket_transfer: 'Entre apartados',
  opening: 'Saldo ya apartado',
  calendar_rule: 'Regla de fecha',
}

export function isSystemBucket(bucket: SavingsBucket): boolean {
  return bucket.rule_type !== 'custom'
}

export async function createBucket(
  existing: SavingsBucket[],
  fields: Pick<SavingsBucket, 'name' | 'target' | 'target_date' | 'account_id' | 'income_share' | 'initial_balance'>,
): Promise<SavingsBucket> {
  const order = Math.max(0, ...existing.filter((b) => b.rule_type === 'custom').map((b) => b.sort_order ?? 0)) + 1
  const bucket = newRecord<SavingsBucket>({ ...fields, rule_type: 'custom', sort_order: order, archived: false })
  await putMany('savings_buckets', [bucket])
  return bucket
}

export async function setBucketArchived(bucket: SavingsBucket, archived: boolean): Promise<void> {
  const updated: SavingsBucket = { ...bucket, archived, updated_at: new Date().toISOString() }
  await writeAcross([{ store: 'savings_buckets', put: [updated] }])
}

export async function swapBucketOrder(a: SavingsBucket, b: SavingsBucket): Promise<void> {
  const now = new Date().toISOString()
  const first: SavingsBucket = { ...a, sort_order: b.sort_order ?? 0, updated_at: now }
  const second: SavingsBucket = { ...b, sort_order: a.sort_order ?? 0, updated_at: now }
  await writeAcross([{ store: 'savings_buckets', put: [first, second] }])
}

export async function transferBetweenBuckets(from: SavingsBucket, to: SavingsBucket, amount: number, reason: string): Promise<void> {
  const transfer_id = crypto.randomUUID()
  const date = todayIso()
  const move = (bucket: SavingsBucket, signed: number) =>
    newRecord<BucketMove>({ bucket_id: bucket.uuid, amount: signed, reason, source: 'bucket_transfer', date, income_tx_id: null, transfer_id })
  await putMany('bucket_moves', [move(from, -amount), move(to, amount)])
}

const linkedMove = (bucket: SavingsBucket, amount: number, reason: string, txId: string, date: string) =>
  newRecord<BucketMove>({ bucket_id: bucket.uuid, amount, reason, source: 'manual', date, income_tx_id: null, tx_id: txId })

interface BucketTransferFields {
  from: Account
  to: Account
  amount: number
  date?: string
  notes: string
  reason: string
  fromBucket?: SavingsBucket | null
  toBucket?: SavingsBucket | null
}

/** One account transfer and the apartado moves it carries, in one write. Deleting the transfer reverses the moves. */
export async function transferWithBuckets(fields: BucketTransferFields): Promise<void> {
  const batch = transferWithBucketsBatch(fields)
  await recordWithBucketMoves(batch.records[0], batch.moves)
}

/** The rows of `transferWithBuckets`, for a caller that saves them together with its own movement. */
export function transferWithBucketsBatch(fields: BucketTransferFields): LedgerBatch {
  const date = fields.date ?? todayIso()
  const transfer = draftTransaction({
    type: 'transfer',
    amount: fields.amount,
    date,
    account_id: fields.from.uuid,
    to_account_id: fields.to.uuid,
    bucket_id: (fields.toBucket ?? fields.fromBucket)?.uuid ?? null,
    notes: fields.notes,
  })
  const moves = [
    fields.fromBucket ? linkedMove(fields.fromBucket, -fields.amount, fields.reason, transfer.uuid, date) : null,
    fields.toBucket ? linkedMove(fields.toBucket, fields.amount, fields.reason, transfer.uuid, date) : null,
  ].filter((move) => move !== null)
  return { records: [transfer], moves }
}

export function fundFromBucket(fields: { bucket: SavingsBucket; from: Account; to: Account; amount: number; reason: string }): Promise<void> {
  return transferWithBuckets({ ...fields, notes: `Desde el apartado ${fields.bucket.name}`, fromBucket: fields.bucket })
}

/** Rows that bring money out of an apartado's savings account, saved by the caller with its own movement. */
export function fundFromBucketBatch(fields: { bucket: SavingsBucket; from: Account; to: Account; amount: number; reason: string }): LedgerBatch {
  return transferWithBucketsBatch({ ...fields, notes: `Desde el apartado ${fields.bucket.name}`, fromBucket: fields.bucket })
}

export function depositToBucket(fields: { bucket: SavingsBucket; from: Account; to: Account; amount: number; reason: string }): Promise<void> {
  return transferWithBuckets({ ...fields, notes: `Al apartado ${fields.bucket.name}`, toBucket: fields.bucket })
}

/** Pesos already in the apartado's account, not yet claimed by any apartado. No account moves. */
export function assignUnassigned(bucket: SavingsBucket, account: Account, amount: number): Promise<void> {
  return moveToBucket(bucket, { amount, reason: `Ya estaba en ${account.name}` })
}

/**
 * Fijar saldo for an apartado in a savings account. A higher total claims unassigned pesos first, then raises the
 * account by the rest with one adjustment. A lower total leaves the difference in the account, unassigned.
 */
export async function fijarSaldoInAccount(bucket: SavingsBucket, account: Account, gap: number, unassigned: number): Promise<void> {
  if (gap === 0) return
  if (gap < 0) return moveToBucket(bucket, { amount: gap, reason: 'Ajuste del saldo fijado' })
  const { fromUnassigned, added } = fijarInAccountSplit(gap, unassigned)
  const date = todayIso()
  const claimed = fromUnassigned > 0
    ? newRecord<BucketMove>({ bucket_id: bucket.uuid, amount: fromUnassigned, reason: `Ya estaba en ${account.name}`, source: 'manual', date, income_tx_id: null })
    : null
  if (added === 0) return putMany('bucket_moves', [claimed!])
  const adjustment = draftTransaction({ type: 'adjustment', amount: added, date, account_id: account.uuid, bucket_id: bucket.uuid, notes: `Saldo inicial · ${bucket.name}` })
  const moves = [linkedMove(bucket, added, 'Saldo inicial', adjustment.uuid, date), claimed].filter((move) => move !== null)
  await recordWithBucketMoves(adjustment, moves)
}

export interface BucketSplit {
  bucket: SavingsBucket
  amount: number
}

/** Actualizar saldo on a savings account: one adjustment, and the part of the gap each apartado takes. */
export async function updateSavingsBalance(account: Account, actual: number, splits: BucketSplit[]): Promise<void> {
  const gap = roundMoney(actual - account.current_balance)
  if (gap === 0) return
  const date = todayIso()
  const reason = gap > 0 ? 'Rendimientos' : 'Ajuste de saldo'
  const adjustment = draftTransaction({ type: 'adjustment', amount: gap, date, account_id: account.uuid, notes: reason })
  const moves = splits.filter((split) => split.amount !== 0).map((split) => linkedMove(split.bucket, split.amount, reason, adjustment.uuid, date))
  await recordWithBucketMoves(adjustment, moves)
}

export async function fijarSaldo(bucket: SavingsBucket, gap: number): Promise<void> {
  if (gap === 0) return
  await moveToBucket(bucket, {
    amount: gap,
    reason: gap > 0 ? 'Saldo ya apartado' : 'Ajuste del saldo fijado',
    source: 'opening',
  })
}

/** The opening portion becomes a normal reserve: one reversing opening row and one manual row. */
export async function recognizeOpening(bucket: SavingsBucket, amount: number): Promise<void> {
  const date = todayIso()
  const row = (signed: number, source: BucketMoveSource) =>
    newRecord<BucketMove>({
      bucket_id: bucket.uuid,
      amount: signed,
      reason: 'Ya está en el banco',
      source,
      date,
      income_tx_id: null,
    })
  await putMany('bucket_moves', [row(-amount, 'opening'), row(amount, 'manual')])
}

export async function withdrawFromBucket(bucket: SavingsBucket, fields: { fromReserved: number; fromOpening: number; reason: string }): Promise<void> {
  const date = todayIso()
  const rows = [
    fields.fromReserved > 0
      ? newRecord<BucketMove>({ bucket_id: bucket.uuid, amount: -fields.fromReserved, reason: fields.reason, source: 'manual', date, income_tx_id: null })
      : null,
    fields.fromOpening > 0
      ? newRecord<BucketMove>({ bucket_id: bucket.uuid, amount: -fields.fromOpening, reason: fields.reason, source: 'opening', date, income_tx_id: null })
      : null,
  ].filter((row) => row !== null)
  await putMany('bucket_moves', rows)
}

export async function undoOpeningWithdrawal(move: BucketMove): Promise<void> {
  await putMany('bucket_moves', [
    newRecord<BucketMove>({
      bucket_id: move.bucket_id,
      amount: -move.amount,
      reason: 'Se deshizo el retiro',
      source: 'opening',
      date: todayIso(),
      income_tx_id: null,
      reverses_id: move.uuid,
    }),
  ])
}

export async function moveToBucket(
  bucket: SavingsBucket,
  fields: { amount: number; reason: string; source?: BucketMoveSource; date?: string; income_tx_id?: string | null },
): Promise<void> {
  await putMany('bucket_moves', [
    newRecord<BucketMove>({
      bucket_id: bucket.uuid,
      amount: fields.amount,
      reason: fields.reason,
      source: fields.source ?? 'manual',
      date: fields.date ?? todayIso(),
      income_tx_id: fields.income_tx_id ?? null,
    }),
  ])
}

export interface RuleMove {
  bucket: SavingsBucket
  amount: number
  reason: string
}

/**
 * Applies a savings rule. An apartado in bank or cash only gets a reserve. One in a savings or investment account
 * also gets a transfer from the income's account, so the pesos really leave bank and Disponible real drops; deleting
 * that transfer takes the reserve back. Transfers and moves are one write.
 */
export async function applyIncomeRule(fields: {
  source: Exclude<BucketMoveSource, 'manual'>
  incomeTxId: string
  incomeAccount: Account
  accounts: Account[]
  reconcile: { account: Account; actual: number } | null
  moves: RuleMove[]
}): Promise<void> {
  const date = todayIso()
  // The balance correction is saved in the same write, so a failure never leaves it applied without the rule.
  const gap = fields.reconcile ? roundMoney(fields.reconcile.actual - fields.reconcile.account.current_balance) : 0
  const adjustment = fields.reconcile && gap !== 0
    ? draftTransaction({ type: 'adjustment', amount: gap, date, account_id: fields.reconcile.account.uuid })
    : null
  const moves = fields.moves.filter((move) => move.amount > 0)
  const transfers: Transaction[] = []
  const rows = moves.map((move) => {
    const target = ruleTransferTarget(move.bucket, fields.incomeAccount, fields.accounts)
    const transfer = target
      ? draftTransaction({
          type: 'transfer',
          amount: move.amount,
          date,
          account_id: fields.incomeAccount.uuid,
          to_account_id: target.uuid,
          bucket_id: move.bucket.uuid,
          notes: `Al apartado ${move.bucket.name}`,
        })
      : null
    if (transfer) transfers.push(transfer)
    return newRecord<BucketMove>({
      bucket_id: move.bucket.uuid,
      amount: move.amount,
      reason: move.reason,
      source: fields.source,
      date,
      income_tx_id: fields.incomeTxId,
      tx_id: transfer?.uuid ?? null,
    })
  })
  const records = adjustment ? [adjustment, ...transfers] : transfers
  if (records.length === 0 && rows.length === 0) return
  await recordManyWithBucketMoves(records, rows)
}

/**
 * Applies a calendar savings rule. Same liquid vs Ahorro transfer behavior as income rules; tagged with
 * rule_id + rule_period so the same period never applies twice.
 */
export async function applyCalendarRule(fields: {
  ruleId: string
  period: string
  fundingAccount: Account
  accounts: Account[]
  moves: RuleMove[]
}): Promise<void> {
  const date = todayIso()
  const moves = fields.moves.filter((move) => move.amount > 0)
  const transfers: Transaction[] = []
  const rows = moves.map((move) => {
    const target = ruleTransferTarget(move.bucket, fields.fundingAccount, fields.accounts)
    const transfer = target
      ? draftTransaction({
          type: 'transfer',
          amount: move.amount,
          date,
          account_id: fields.fundingAccount.uuid,
          to_account_id: target.uuid,
          bucket_id: move.bucket.uuid,
          notes: `Al apartado ${move.bucket.name}`,
        })
      : null
    if (transfer) transfers.push(transfer)
    return newRecord<BucketMove>({
      bucket_id: move.bucket.uuid,
      amount: move.amount,
      reason: move.reason,
      source: 'calendar_rule',
      date,
      income_tx_id: null,
      tx_id: transfer?.uuid ?? null,
      rule_id: fields.ruleId,
      rule_period: fields.period,
    })
  })
  if (transfers.length === 0 && rows.length === 0) return
  await recordManyWithBucketMoves(transfers, rows)
}

export async function updateBucket(
  bucket: SavingsBucket,
  fields: Pick<SavingsBucket, 'name' | 'target' | 'target_date' | 'account_id' | 'income_share' | 'initial_balance'>,
): Promise<void> {
  const updated: SavingsBucket = { ...bucket, ...fields, updated_at: new Date().toISOString() }
  await writeAcross([{ store: 'savings_buckets', put: [updated] }])
}

export async function updateSettings(settings: Settings, fields: Partial<Omit<Settings, 'uuid' | 'updated_at'>>): Promise<void> {
  const updated: Settings = { ...settings, ...fields, updated_at: new Date().toISOString() }
  await writeAcross([{ store: 'settings', put: [updated] }])
}
