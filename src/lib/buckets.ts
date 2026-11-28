import type { Account, BucketMove, RecurringItem, SavingsBucket } from '../db/types'
import { isLiquid } from './accounts'
import { FALLBACK_CYCLE_DAYS, incomeCycle, itemOccurrences, mainIncomes } from './cycle'
import { dateToIso, daysBetween, isoToDate } from './dates'
import { roundMoney } from './money'

/** The Saldo inicial set in Editar. It is not a move, so it never shows in the history. */
export function initialBalance(bucket: Pick<SavingsBucket, 'initial_balance'>): number {
  return bucket.initial_balance ?? 0
}

export function bucketBalance(bucket: SavingsBucket, moves: BucketMove[]): number {
  return roundMoney(initialBalance(bucket) + moves.filter((move) => move.bucket_id === bucket.uuid).reduce((sum, move) => sum + move.amount, 0))
}

export function isHeldInLiquid(bucket: Pick<SavingsBucket, 'account_id'>, accounts: Account[]): boolean {
  return homeAccount(bucket, accounts) === undefined
}

/** The savings or investment account an apartado lives in. Undefined when it sits in bank or cash. */
export function homeAccount(bucket: Pick<SavingsBucket, 'account_id'>, accounts: Account[]): Account | undefined {
  if (!bucket.account_id) return undefined
  const account = accounts.find((a) => a.uuid === bucket.account_id)
  return account && !isLiquid(account) ? account : undefined
}

/**
 * Where a savings rule has to move money for this apartado: its savings or investment account, when the income
 * landed in bank or cash. Undefined when the apartado lives in bank or cash, so a reserve is enough.
 */
export function ruleTransferTarget(bucket: Pick<SavingsBucket, 'account_id'>, incomeAccount: Account, accounts: Account[]): Account | undefined {
  const home = homeAccount(bucket, accounts)
  if (!home || home.archived || home.uuid === incomeAccount.uuid || !isLiquid(incomeAccount)) return undefined
  return home
}

/** A savings or investment account with at least one apartado: its balance is the sum of its apartados, never typed in. */
export function derivesBalance(account: Account, buckets: SavingsBucket[]): boolean {
  return account.type !== 'unassigned' && !isLiquid(account) && buckets.some((bucket) => !bucket.archived && bucket.account_id === account.uuid)
}

/** Accounts as the app shows them: each account that derives its balance carries the sum of its apartados. */
export function withDerivedBalances(accounts: Account[], buckets: SavingsBucket[], moves: BucketMove[]): Account[] {
  return accounts.map((account) => {
    if (!derivesBalance(account, buckets)) return account
    const total = roundMoney(bucketsInAccount(account.uuid, buckets, moves).reduce((sum, row) => sum + row.balance, 0))
    return total === account.current_balance ? account : { ...account, current_balance: total }
  })
}

export interface HeldBucket {
  bucket: SavingsBucket
  balance: number
}

export function bucketsInAccount(accountId: string, buckets: SavingsBucket[], moves: BucketMove[]): HeldBucket[] {
  return buckets
    .filter((bucket) => !bucket.archived && bucket.account_id === accountId)
    .map((bucket) => ({ bucket, balance: bucketBalance(bucket, moves) }))
}

/** Money in the account that no apartado claims. Negative when the apartados add up to more than the account. */
export function unassignedIn(account: Account, buckets: SavingsBucket[], moves: BucketMove[]): number {
  const held = bucketsInAccount(account.uuid, buckets, moves).reduce((sum, row) => sum + row.balance, 0)
  return roundMoney(account.current_balance - held)
}

/** Splits `amount` (centavos) by weight. The rounding remainder lands on the heaviest line. Without weight, nothing is split. */
export function proportionalSplit(amount: number, weights: { id: string; weight: number }[]): Record<string, number> {
  const positive = weights.filter((row) => row.weight > 0)
  const total = positive.reduce((sum, row) => sum + row.weight, 0)
  const split: Record<string, number> = Object.fromEntries(weights.map((row) => [row.id, 0]))
  if (total <= 0 || amount === 0) return split
  const cents = roundMoney(amount)
  let assigned = 0
  for (const row of positive) {
    const share = Math.trunc((cents * row.weight) / total)
    split[row.id] = share
    assigned += share
  }
  const heaviest = positive.reduce((best, row) => (row.weight > best.weight ? row : best))
  split[heaviest.id] = split[heaviest.id] + (cents - assigned)
  return split
}

/** Opening moves alone (Fijar saldo, withdrawals from it), without the Saldo inicial. */
export function openingMoves(bucketId: string, moves: BucketMove[]): number {
  return roundMoney(moves.filter((move) => move.bucket_id === bucketId && move.source === 'opening').reduce((sum, move) => sum + move.amount, 0))
}

/**
 * Money in the apartado that is not part of the bank: Fijar saldo, plus the Saldo inicial of an apartado in bank or
 * cash. An apartado in a savings account holds its Saldo inicial inside that account, so it is not opening money.
 */
export function openingBalance(bucket: SavingsBucket, moves: BucketMove[]): number {
  const initial = bucket.account_id ? 0 : initialBalance(bucket)
  return roundMoney(initial + openingMoves(bucket.uuid, moves))
}

/** The part reserved from bank, cash, or Saldo sin origen: Apartar, income rules, and moves between apartados. */
export function reservedBalance(bucket: SavingsBucket, moves: BucketMove[]): number {
  return roundMoney(bucketBalance(bucket, moves) - openingBalance(bucket, moves))
}

export function bucketsInLiquid(buckets: SavingsBucket[], moves: BucketMove[], accounts: Account[]): number {
  return roundMoney(
    buckets
      .filter((bucket) => isHeldInLiquid(bucket, accounts))
      .reduce((sum, bucket) => sum + Math.max(0, reservedBalance(bucket, moves)), 0),
  )
}

/** Gap to append as one opening move. Refuses a total under the reserved part. */
export function fijarGap(balance: number, reserved: number, nextTotal: number): { gap: number } | { error: 'below_reserved' } {
  if (nextTotal < reserved) return { error: 'below_reserved' }
  return { gap: roundMoney(nextTotal - balance) }
}

/** Fijar saldo on an apartado in a savings account: a higher total claims the account's unassigned pesos first, then adds the rest. */
export function fijarInAccountSplit(gap: number, unassigned: number): { fromUnassigned: number; added: number } {
  if (gap <= 0) return { fromUnassigned: 0, added: 0 }
  const fromUnassigned = roundMoney(Math.min(gap, Math.max(0, unassigned)))
  return { fromUnassigned, added: roundMoney(gap - fromUnassigned) }
}

/** Reserved pesos are released first. Only what remains comes out of the opening part. */
export function withdrawSplit(reserved: number, amount: number): { fromReserved: number; fromOpening: number } {
  const fromReserved = roundMoney(Math.min(Math.max(0, reserved), amount))
  return { fromReserved, fromOpening: roundMoney(amount - fromReserved) }
}

export function incomeEventsUntil(recurring: RecurringItem[], today: Date, until: Date): number {
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 12)
  const end = new Date(until.getFullYear(), until.getMonth(), until.getDate() + 1, 12)
  if (end <= from) return 0
  const items = mainIncomes(recurring)
  if (items.length === 0) return Math.ceil(daysBetween(from, end) / FALLBACK_CYCLE_DAYS)
  return items.reduce((sum, item) => sum + itemOccurrences(item, from, end).length, 0)
}

export interface TargetPace {
  remaining: number
  events: number
  perIncome: number | null
  overdue: boolean
}

export function targetPace(bucket: SavingsBucket, balance: number, recurring: RecurringItem[], today: Date): TargetPace | null {
  if (!bucket.target || bucket.target <= 0 || !bucket.target_date) return null
  const remaining = roundMoney(Math.max(0, bucket.target - balance))
  const events = incomeEventsUntil(recurring, today, isoToDate(bucket.target_date))
  return {
    remaining,
    events,
    perIncome: remaining > 0 && events > 0 ? Math.ceil(remaining / events) : null,
    overdue: remaining > 0 && events === 0,
  }
}

export interface CycleSetAside {
  since: Date
  amount: number
  required: number | null
}

export function setAsideThisCycle(bucket: SavingsBucket, moves: BucketMove[], recurring: RecurringItem[], today: Date): CycleSetAside {
  const since = incomeCycle(recurring, today).start
  const from = dateToIso(since)
  const cycleMoves = moves.filter((move) => move.bucket_id === bucket.uuid && move.date >= from)
  // A move later taken back (deleted income or transfer, undo, corrected rule) never counts as set aside.
  const reversed = new Set(moves.filter((move) => move.bucket_id === bucket.uuid && move.reverses_id).map((move) => move.reverses_id))
  const amount = cycleMoves
    .filter((move) => move.amount > 0 && move.source !== 'bucket_transfer' && move.source !== 'opening' && !move.reverses_id && !reversed.has(move.uuid))
    .reduce((sum, move) => sum + move.amount, 0)
  const startBalance = bucketBalance(bucket, moves) - cycleMoves.reduce((sum, move) => sum + move.amount, 0)
  const dayBefore = new Date(since.getFullYear(), since.getMonth(), since.getDate() - 1, 12)
  const required = targetPace(bucket, roundMoney(startBalance), recurring, dayBefore)?.perIncome ?? null
  return { since, amount: roundMoney(amount), required }
}

export interface BucketFunding {
  bucket: SavingsBucket
  account: Account
  amount: number
}

export function bucketFundingOptions(
  buckets: SavingsBucket[],
  moves: BucketMove[],
  accounts: Account[],
  payFrom: Account,
  needed: number,
): BucketFunding[] {
  if (needed <= 0) return []
  return buckets.flatMap((bucket) => {
    const account = accounts.find((a) => a.uuid === bucket.account_id)
    if (bucket.archived || !account || account.archived || isLiquid(account) || account.uuid === payFrom.uuid) return []
    const amount = roundMoney(Math.min(needed, bucketBalance(bucket, moves), account.current_balance))
    return amount > 0 ? [{ bucket, account, amount }] : []
  })
}

export function bucketHistory(bucket: SavingsBucket, moves: BucketMove[]): BucketMove[] {
  return moves
    .filter((move) => move.bucket_id === bucket.uuid)
    .sort((a, b) => b.date.localeCompare(a.date) || b.updated_at.localeCompare(a.updated_at))
}
