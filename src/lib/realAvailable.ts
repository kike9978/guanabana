import type { Tone } from '../components/hud'
import type { Account, CreditCard, FxTrip } from '../db/types'
import { isForeignCash, isHomeLiquid, rateForAccount, toMxn } from './fx'
import { roundMoney, sumMoney } from './money'
import { payableBalance } from './msi'

export interface RealAvailableBreakdown {
  bank: number
  cash: number
  /** Foreign cash converted at the trip rate (included in `cash`). */
  foreignCash: number
  unassigned: number
  ccReserve: number
  ccMsiPending: number
  billsBeforeNextIncome: number
  invoicesOutstanding: number
  loanInstallmentsBeforeNextIncome: number
  bucketsInLiquid: number
  buffer: number
  total: number
  /** Spendable from bank only: reserves charged to bank first (`total − cash − unassigned`). */
  bankSpendable: number
  /** True when foreign cash has no trip rate for `asOf`, so it was left out of liquid. */
  foreignCashUnrated: boolean
  /** True when any foreign cash entered via a trip rate (Disponible real is an estimate). */
  fxEstimate: boolean
}

export interface RealAvailableInput {
  accounts: Account[]
  cards: CreditCard[]
  buffer: number
  billsBeforeNextIncome?: number
  invoicesOutstanding?: number
  loanInstallmentsBeforeNextIncome?: number
  bucketsInLiquid?: number
  msiPending?: Record<string, number>
  trips?: FxTrip[]
  /** Date used to pick the trip rate for foreign cash. Defaults to today ISO when omitted by callers that pass trips. */
  asOf?: string
}

function sumHomeBalances(accounts: Account[], type: Account['type']): number {
  const balances = accounts
    .filter((account) => account.type === type && isHomeLiquid(account))
    .map((account) => account.current_balance)
  return sumMoney(balances)
}

/** Every card reserves its whole payable balance; the strategy only changes the next payment. */
export function ccReserve(cards: CreditCard[], msiPending: Record<string, number> = {}): number {
  return sumMoney(cards.map((card) => payableBalance(card, msiPending)))
}

export function computeRealAvailable({
  accounts,
  cards,
  buffer,
  billsBeforeNextIncome = 0,
  invoicesOutstanding = 0,
  loanInstallmentsBeforeNextIncome = 0,
  bucketsInLiquid = 0,
  msiPending = {},
  trips = [],
  asOf,
}: RealAvailableInput): RealAvailableBreakdown {
  const bank = sumHomeBalances(accounts, 'checking')
  const homeCash = sumHomeBalances(accounts, 'cash')
  const unassigned = sumHomeBalances(accounts, 'unassigned')
  const reserve = ccReserve(cards, msiPending)
  const fullDebt = ccReserve(cards)

  let foreignCash = 0
  let foreignCashUnrated = false
  let fxEstimate = false
  if (asOf) {
    for (const account of accounts) {
      if (!isForeignCash(account) || account.archived) continue
      const rate = rateForAccount(account, trips, asOf)
      if (rate == null) {
        if (account.current_balance !== 0) foreignCashUnrated = true
        continue
      }
      foreignCash = roundMoney(foreignCash + toMxn(account.current_balance, rate))
      fxEstimate = true
    }
  } else {
    for (const account of accounts) {
      if (isForeignCash(account) && account.current_balance !== 0) foreignCashUnrated = true
    }
  }

  const cash = roundMoney(homeCash + foreignCash)
  const roundedUnassigned = roundMoney(unassigned)
  const total = roundMoney(
    bank +
      cash +
      unassigned -
      reserve -
      billsBeforeNextIncome -
      invoicesOutstanding -
      loanInstallmentsBeforeNextIncome -
      bucketsInLiquid -
      buffer,
  )

  return {
    bank: roundMoney(bank),
    cash,
    foreignCash: roundMoney(foreignCash),
    unassigned: roundedUnassigned,
    ccReserve: roundMoney(reserve),
    ccMsiPending: roundMoney(fullDebt - reserve),
    billsBeforeNextIncome,
    invoicesOutstanding,
    loanInstallmentsBeforeNextIncome,
    bucketsInLiquid,
    buffer,
    total,
    bankSpendable: roundMoney(total - cash - roundedUnassigned),
    foreignCashUnrated,
    fxEstimate,
  }
}

const TIGHT_SHARE_OF_LIQUID = 0.1

export function realAvailableTone(breakdown: RealAvailableBreakdown, hasMoneyData: boolean): Tone {
  if (!hasMoneyData) return 'empty'
  if (breakdown.total < 0) return 'shortfall'
  const liquid = breakdown.bank + breakdown.cash + breakdown.unassigned
  if (breakdown.total <= liquid * TIGHT_SHARE_OF_LIQUID) return 'tight'
  return 'safe'
}
