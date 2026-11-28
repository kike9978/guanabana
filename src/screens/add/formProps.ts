import type { AddPrefill, AddType } from '../../app/navigation'
import type { Transaction } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'

export interface AddFormProps {
  data: MoneyData
  onDone: () => void
  onNext?: (type: AddType, prefill: AddPrefill) => void
  onOpenAccounts: () => void
  /** Opens Planear with a new wish filled in from this form. */
  onPlanWish?: (prefill: AddPrefill) => void
  prefill?: AddPrefill
  editing?: Transaction
}
