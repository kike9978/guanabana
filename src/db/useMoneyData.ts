import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react'
import { withDerivedBalances } from '../lib/buckets'
import { dateToIso, isoToDate } from '../lib/dates'
import { moneySnapshot, type MoneySnapshot } from '../lib/snapshot'
import { useClock } from '../lib/useClock'
import { UNCATEGORIZED_KEY } from './seed'
import type {
  Account,
  BucketMove,
  Budget,
  Category,
  CreditCard,
  Item,
  Loan,
  LoanInstallment,
  Place,
  RecurringItem,
  RecurringOverride,
  SavingsBucket,
  Settings,
  Transaction,
  TransactionLine,
} from './types'
import { useRecords } from './useRecords'

const BUCKET_ORDER: Record<SavingsBucket['rule_type'], number> = { emergency: 0, retirement: 1, travel: 2, custom: 3 }

function compareBuckets(a: SavingsBucket, b: SavingsBucket): number {
  return BUCKET_ORDER[a.rule_type] - BUCKET_ORDER[b.rule_type] || (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name, 'es')
}

export interface MoneyData {
  loaded: boolean
  accounts: Account[]
  cards: CreditCard[]
  categories: Category[]
  transactions: Transaction[]
  recurring: RecurringItem[]
  overrides: RecurringOverride[]
  loans: Loan[]
  installments: LoanInstallment[]
  buckets: SavingsBucket[]
  bucketMoves: BucketMove[]
  budgets: Budget[]
  settings: Settings | undefined
  lines: TransactionLine[]
  items: Item[]
  places: Place[]
}

function useLoadMoneyData(): MoneyData {
  const accounts = useRecords<Account>('accounts')
  const cards = useRecords<CreditCard>('credit_cards')
  const categories = useRecords<Category>('categories')
  const transactions = useRecords<Transaction>('transactions')
  const recurring = useRecords<RecurringItem>('recurring_items')
  const overrides = useRecords<RecurringOverride>('recurring_overrides')
  const loans = useRecords<Loan>('loans')
  const installments = useRecords<LoanInstallment>('loan_installments')
  const buckets = useRecords<SavingsBucket>('savings_buckets')
  const bucketMoves = useRecords<BucketMove>('bucket_moves')
  const budgets = useRecords<Budget>('budgets')
  const settings = useRecords<Settings>('settings')
  const lines = useRecords<TransactionLine>('transaction_lines')
  const items = useRecords<Item>('items')
  const places = useRecords<Place>('places')

  // Each sorted list only changes when its own store does, so screens can memoize on them.
  const sortedItems = useMemo(() => [...(items ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es')), [items])
  const sortedPlaces = useMemo(() => [...(places ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es')), [places])
  const sortedCategories = useMemo(
    () =>
      [...(categories ?? [])].sort(
        (a, b) => Number(a.key === UNCATEGORIZED_KEY) - Number(b.key === UNCATEGORIZED_KEY) || a.name.localeCompare(b.name, 'es'),
      ),
    [categories],
  )
  const sortedBuckets = useMemo(() => [...(buckets ?? [])].sort(compareBuckets), [buckets])
  // Savings accounts with apartados show the sum of their apartados, not the stored balance.
  const shownAccounts = useMemo(() => withDerivedBalances(accounts ?? EMPTY, buckets ?? EMPTY, bucketMoves ?? EMPTY), [accounts, buckets, bucketMoves])

  return useMemo(
    () => ({
      loaded: [accounts, cards, categories, transactions, recurring, overrides, loans, installments, buckets, bucketMoves, budgets, settings, lines, items, places].every(
        (rows) => rows !== null,
      ),
      lines: lines ?? EMPTY,
      items: sortedItems,
      places: sortedPlaces,
      accounts: shownAccounts,
      cards: cards ?? EMPTY,
      categories: sortedCategories,
      transactions: transactions ?? EMPTY,
      recurring: recurring ?? EMPTY,
      overrides: overrides ?? EMPTY,
      loans: loans ?? EMPTY,
      installments: installments ?? EMPTY,
      buckets: sortedBuckets,
      bucketMoves: bucketMoves ?? EMPTY,
      budgets: budgets ?? EMPTY,
      settings: settings?.[0],
    }),
    [accounts, cards, categories, transactions, recurring, overrides, loans, installments, buckets, bucketMoves, budgets, settings, lines, items, places, sortedItems, sortedPlaces, sortedCategories, sortedBuckets, shownAccounts],
  )
}

/** Shared empty list while a store loads, so the reference stays stable. Never mutated. */
const EMPTY: never[] = []

interface MoneyContextValue {
  data: MoneyData
  snapshot: MoneySnapshot
}

const MoneyContext = createContext<MoneyContextValue | null>(null)

const MINUTE = 60_000

/**
 * Loads every store once for the whole app, instead of once per screen. The value also changes when the day does,
 * so screens that read today's date redraw after midnight without a reload.
 */
export function MoneyDataProvider({ children }: { children: ReactNode }) {
  const data = useLoadMoneyData()
  const day = dateToIso(useClock(MINUTE))
  const snapshot = useMemo(() => moneySnapshot(data, isoToDate(day)), [data, day])
  const value = useMemo(() => ({ data, snapshot }), [data, snapshot])
  return createElement(MoneyContext.Provider, { value }, children)
}

function useMoneyContext(): MoneyContextValue {
  const value = useContext(MoneyContext)
  if (!value) throw new Error('useMoneyData needs <MoneyDataProvider>')
  return value
}

export function useMoneyData(): MoneyData {
  return useMoneyContext().data
}

/** Today's Disponible real, cycle, and commitments, computed once per data change or day. */
export function useMoneySnapshot(): MoneySnapshot {
  return useMoneyContext().snapshot
}
