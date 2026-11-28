export interface BaseRecord {
  uuid: string
  updated_at: string
}

export type AccountType = 'checking' | 'cash' | 'savings' | 'unassigned'

export interface Account extends BaseRecord {
  name: string
  type: AccountType
  currency: 'MXN'
  current_balance: number
  /** What the account held before any movement. Lets the app check that `current_balance` still matches the ledger. */
  opening_balance?: number
  balance_date: string
  archived?: boolean
}

export type PaymentStrategy = 'full' | 'statement' | 'minimum'

export interface CreditCard extends BaseRecord {
  name: string
  limit: number
  current_balance: number
  /** Debt before any movement. Lets the app check that `current_balance` still matches the ledger. */
  opening_balance?: number
  statement_day: number
  due_day: number
  payment_strategy: PaymentStrategy
  /** What the statement of `statement_date` billed, when the user entered it. */
  statement_balance?: number | null
  minimum_payment?: number | null
  /** The cut `statement_balance` and `minimum_payment` belong to; older cuts are ignored. */
  statement_date?: string | null
  archived?: boolean
}

export type TransactionType = 'income' | 'expense' | 'transfer' | 'cc_payment' | 'adjustment'
export type PaymentMethod = 'bank' | 'cash' | 'credit_card' | 'unassigned'
export type RecordSource = 'manual' | 'ai_manual' | 'import'

export interface Transaction extends BaseRecord {
  date: string
  type: TransactionType
  amount: number
  currency: 'MXN'
  account_id: string | null
  to_account_id: string | null
  cc_id: string | null
  category_id: string | null
  place_id: string | null
  payment_method: PaymentMethod | null
  notes: string
  source: RecordSource
  recurring_id?: string | null
  occurrence?: string | null
  loan_installment_id?: string | null
  loan_extra_id?: string | null
  bucket_id?: string | null
  /** The money handed over when lending: an expense that is not spending. */
  loan_id?: string | null
  /** Card expense split into interest-free monthly charges (meses sin intereses). */
  msi_months?: number | null
  /** The wish this purchase fulfilled. */
  plan_item_id?: string | null
}

export type BucketRule = 'emergency' | 'retirement' | 'travel'

export type BucketKind = BucketRule | 'custom'

export interface SavingsBucket extends BaseRecord {
  name: string
  rule_type: BucketKind
  target: number | null
  target_date?: string | null
  account_id: string | null
  sort_order?: number
  archived?: boolean
  income_share?: IncomeShare | null
  /** What the apartado already held when it was set up. Counts in its balance without a move; not part of any account. */
  initial_balance?: number | null
}

export interface IncomeShare {
  income: 'first' | 'second' | 'both'
  amount: number
}

export type BucketMoveSource = 'manual' | 'first_income' | 'second_income' | 'bucket_transfer' | 'opening'

export interface BucketMove extends BaseRecord {
  bucket_id: string
  amount: number
  date: string
  reason: string
  source: BucketMoveSource
  income_tx_id?: string | null
  transfer_id?: string | null
  tx_id?: string | null
  reverses_id?: string | null
  /** A later card payment that spends a wish's apartado. */
  plan_item_id?: string | null
}

export type RepeatFrequency = 'monthly' | 'weekly' | 'once'

export interface RecurringItem extends BaseRecord {
  name: string
  type: 'bill' | 'income'
  amount: number | null
  /** Missing on rows saved before repeat rules: read as monthly, every 1. */
  frequency?: RepeatFrequency
  /** Months (1, 2, 3, 6, 12) or weeks (1–4) between occurrences, counted from `start_date`. Ignored when `once`. */
  interval?: number
  /** Monthly only. Weekly items fall on the weekday of `start_date`. A one-time bill stores the day of its due date. */
  due_day: number
  account_id: string | null
  cc_id?: string | null
  category_id: string | null
  /** First date of the series. For `once`, the date the bill should be paid (fecha límite). */
  start_date: string
  /** One-time bills only: the day the invoice was generated. The reserve starts then, not on the due date. */
  issued_on?: string | null
  /**
   * Income only. A main income (salary, quincena) sets the pay cycle and the 1st and 2nd savings rules. A side
   * income still projects but never cuts the cycle short. Missing reads as main, so older rows keep working.
   */
  is_main?: boolean
  active: boolean
}

/** A different reserve for one occurrence. It never writes a transaction; the registered payment stays the record. */
export interface RecurringOverride extends BaseRecord {
  recurring_id: string
  occurrence: string
  amount: number
}

export type LoanDirection = 'borrowed' | 'lent'
export type LoanInterest = 'none' | 'fixed_installment' | 'fixed_rate'
/** `unscheduled` has no installments: payments are abonos that lower the balance. */
export type LoanFrequency = 'monthly' | 'biweekly' | 'per_income' | 'unscheduled'
export type IncomeSlot = 'first' | 'second' | 'both'

export interface Loan extends BaseRecord {
  name: string
  direction: LoanDirection
  lender_label: string
  principal: number
  currency: 'MXN'
  interest: LoanInterest
  rate_annual: number | null
  installment_amount: number | null
  frequency: LoanFrequency
  income_slot?: IncomeSlot | null
  first_due_date: string
  installment_count: number
  pay_from_account_id: string | null
  /** `written_off` is for lent money only: what was collected stays, the unpaid rows stop showing. */
  status: 'active' | 'paid' | 'paused' | 'written_off'
}

export interface LoanInstallment extends BaseRecord {
  loan_id: string
  due_date: string
  amount: number
  principal_part: number
  interest_part: number
  status: 'scheduled' | 'skipped' | 'settled' | 'superseded'
  created_by?: string | null
  replaced_by?: string | null
}

export type PriceUnit = 'pza' | 'kg' | 'g' | 'L' | 'ml'
export type PlaceKind = 'supermarket' | 'market' | 'convenience' | 'other'

/** A store or stall. Not an account: it never holds money. */
export interface Place extends BaseRecord {
  name: string
  normalized_name: string
  kind: PlaceKind
  area: string | null
}

export interface Item extends BaseRecord {
  name: string
  normalized_name: string
  default_unit: PriceUnit
  category_id: string | null
  barcode?: string | null
}

/** One product on an expense. Explains the expense; never moves a balance. */
export interface TransactionLine extends BaseRecord {
  transaction_id: string
  item_id: string
  place_id: string | null
  date: string
  qty: number | null
  unit: PriceUnit
  unit_price: number | null
  line_total: number
  currency: 'MXN'
}

export type AiTask = 'parse_receipt' | 'parse_bank_statement'
export type AiJobStatus = 'prompt_copied' | 'json_pasted' | 'validated' | 'committed' | 'failed'

export interface AiJob extends BaseRecord {
  task: AiTask
  status: AiJobStatus
  prompt_hash: string
  response_hash: string | null
}

export type CategoryKind = 'expense' | 'income'

export interface Category extends BaseRecord {
  key: string
  name: string
  kind: CategoryKind
  parent_id?: string | null
  archived?: boolean
}

export interface Budget extends BaseRecord {
  category_id: string
  month: string | null
  limit_mxn: number
}

export interface ProjectionScenario extends BaseRecord {
  name: string
  amount: number
  date: string
  card_id: string | null
  msi_months?: number | null
  income_monthly: number | null
  extra_expenses: number
  daily_spend?: number
}

export interface BucketDraw {
  bucket_id: string
  amount: number
}

export type PlanPaymentMethod = 'bank' | 'cash' | 'credit_card'

/** A wish on the plan. It projects only; the purchase is written by Ya lo compré. */
export interface PlanItem extends BaseRecord {
  name: string
  /** The price the plan uses. With a range it is the high end. */
  amount: number
  /** Low end of a price range. Missing or null: the price is exact. */
  amount_min?: number | null
  /** Null means “lo antes posible”. With a window it is the window's first day. */
  target_date: string | null
  /** Last day of a date window. Missing or null: one date. Only set with `target_date`. */
  target_date_end?: string | null
  enabled: boolean
  sort_order: number
  payment_method: PlanPaymentMethod
  card_id: string | null
  msi_months: number | null
  category_id: string | null
  bucket_draws: BucketDraw[]
  status: 'planned' | 'dropped'
  /** The purchase that fulfilled it. The wish is bought while that movement exists. */
  tx_id: string | null
  notes: string
  source: RecordSource
}

/** A contribution the plan assumes on each matching payday. Never a bucket move. */
export interface PlannedContribution extends BaseRecord {
  bucket_id: string
  amount: number
  income_slot: IncomeSlot
  enabled: boolean
}

export interface PlanSettings {
  include_rules: boolean
  in_tiempo: boolean
  /** Tiempo's calendar also subtracts the habitual daily spend, once there are 60 days of history. Defaults on. */
  habit_in_tiempo?: boolean
}

export interface Settings extends BaseRecord {
  buffer_mxn: number
  cash_reviewed_at?: string | null
  rule_prompt_dismissed_at?: string | null
  first_income_rule: { target_bucket: 'emergency' }
  second_income_rule: { retirement_pct: number; travel_mxn: number }
  plan?: PlanSettings
  /** The day overdue bills started carrying over past payday. Older unregistered occurrences never reserve. */
  overdue_bills_from?: string | null
}
