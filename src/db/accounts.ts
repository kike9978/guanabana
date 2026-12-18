import { todayIso } from '../lib/dates'
import { roundMoney } from '../lib/money'
import { getAll, newRecord, putMany } from './db'
import { draftTransaction, recordTransaction } from './ledger'
import type { Account, AccountType, CreditCard, PaymentStrategy } from './types'

export const OPENING_ACCOUNT_NAME = 'Saldo sin origen'

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  checking: 'Banco',
  cash: 'Efectivo',
  savings: 'Ahorro o inversión',
  unassigned: 'Sin origen',
}

export const STRATEGY_LABEL: Record<PaymentStrategy, string> = {
  full: 'Pago total',
  statement: 'Saldo al corte',
  minimum: 'Pago mínimo',
}

export function findOpeningAccount(accounts: Account[]): Account | undefined {
  return accounts.find((account) => account.type === 'unassigned')
}

export { isLiquid } from '../lib/accounts'

export async function saveOpeningBalance(amount: number, balanceDate: string): Promise<void> {
  const existing = findOpeningAccount(await getAll<Account>('accounts'))

  const record: Account = existing
    ? {
        ...existing,
        current_balance: amount,
        // Editing the opening amount moves the baseline by the same gap, so the ledger check still holds.
        opening_balance:
          existing.opening_balance === undefined ? undefined : roundMoney(existing.opening_balance + amount - existing.current_balance),
        balance_date: balanceDate,
        updated_at: new Date().toISOString(),
      }
    : newRecord<Account>({
        name: OPENING_ACCOUNT_NAME,
        type: 'unassigned',
        currency: 'MXN',
        current_balance: amount,
        opening_balance: amount,
        balance_date: balanceDate,
      })

  await putMany('accounts', [record])
}

/**
 * With `fromOpening`, the balance is money already counted in Saldo sin origen: the account starts at 0 and a
 * transfer moves it, so it is not counted twice. Without it, the balance is money the app didn't know about.
 */
export async function createAccount(fields: {
  name: string
  type: Exclude<AccountType, 'unassigned'>
  balance: number
  currency?: Account['currency']
  fromOpening?: Account
}) {
  const currency = fields.currency ?? 'MXN'
  if (currency !== 'MXN' && fields.type !== 'cash') throw new Error('Only cash accounts can hold a foreign currency')
  if (currency !== 'MXN' && fields.fromOpening) throw new Error('Opening balance is MXN; fund foreign cash separately')
  const moved = fields.fromOpening ? fields.balance : 0
  const account = newRecord<Account>({
    name: fields.name,
    type: fields.type,
    currency,
    current_balance: fields.balance - moved,
    opening_balance: fields.balance - moved,
    balance_date: todayIso(),
  })
  await putMany('accounts', [account])
  if (fields.fromOpening && moved > 0) {
    await recordTransaction(
      draftTransaction({ type: 'transfer', amount: moved, date: todayIso(), account_id: fields.fromOpening.uuid, to_account_id: account.uuid, notes: 'Saldo sin origen asignado' }),
    )
  }
}

export async function createCard(fields: Omit<CreditCard, 'uuid' | 'updated_at'>) {
  await putMany('credit_cards', [newRecord<CreditCard>({ ...fields, opening_balance: fields.current_balance })])
}

const DEFAULT_ORDER: Record<Account['type'], number> = { checking: 0, cash: 1, unassigned: 2, savings: 3 }

/** Order for account pickers whose first option is the default: bank, then cash, never a savings account first. */
export function byDefaultOrder(a: Pick<Account, 'type'>, b: Pick<Account, 'type'>): number {
  return DEFAULT_ORDER[a.type] - DEFAULT_ORDER[b.type]
}

export function selectable<T extends { uuid: string; archived?: boolean }>(records: T[], keep?: (string | null | undefined)[]): T[] {
  return records.filter((record) => !record.archived || keep?.includes(record.uuid))
}

export function canArchive(record: Account | CreditCard): boolean {
  return record.current_balance === 0 && !('type' in record && record.type === 'unassigned')
}

export async function updateAccount(account: Account, fields: Pick<Account, 'name' | 'type'>): Promise<void> {
  const updated: Account = { ...account, ...fields, updated_at: new Date().toISOString() }
  await putMany('accounts', [updated])
}

export async function updateCard(
  card: CreditCard,
  fields: Pick<
    CreditCard,
    'name' | 'limit' | 'statement_day' | 'due_day' | 'payment_strategy' | 'statement_balance' | 'minimum_payment' | 'statement_date'
  >,
): Promise<void> {
  const updated: CreditCard = { ...card, ...fields, updated_at: new Date().toISOString() }
  await putMany('credit_cards', [updated])
}

export async function setAccountArchived(account: Account, archived: boolean): Promise<void> {
  if (archived && !canArchive(account)) throw new Error('Account balance must be zero to archive')
  const updated: Account = { ...account, archived, updated_at: new Date().toISOString() }
  await putMany('accounts', [updated])
}

export async function setCardArchived(card: CreditCard, archived: boolean): Promise<void> {
  if (archived && !canArchive(card)) throw new Error('Card debt must be zero to archive')
  const updated: CreditCard = { ...card, archived, updated_at: new Date().toISOString() }
  await putMany('credit_cards', [updated])
}

export async function reconcileBalance(target: { account: Account } | { card: CreditCard }, actual: number): Promise<void> {
  const current = 'account' in target ? target.account.current_balance : target.card.current_balance
  const gap = roundMoney(actual - current)
  if (gap === 0) return
  await recordTransaction(
    draftTransaction({
      type: 'adjustment',
      amount: gap,
      date: todayIso(),
      account_id: 'account' in target ? target.account.uuid : null,
      cc_id: 'card' in target ? target.card.uuid : null,
    }),
  )
}
