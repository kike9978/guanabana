import { useState } from 'react'
import { addLabel, type AddPrefill, type AddType } from '../app/navigation'
import { AiBridge } from '../components/AiBridge'
import { Panel } from '../components/hud'
import { StageHeader } from '../components/StageHeader'
import type { Transaction } from '../db/types'
import { useMoneyData } from '../db/useMoneyData'
import { CcPaymentForm } from './add/CcPaymentForm'
import { ExpenseForm } from './add/ExpenseForm'
import { IncomeForm } from './add/IncomeForm'
import { CalendarRuleForm } from './add/CalendarRuleForm'
import { IncomeRuleForm } from './add/IncomeRuleForm'
import { TransferForm } from './add/TransferForm'
import { LoanForm } from './loans/LoanForm'
import { BucketForm } from './ahorro/BucketForm'
import { RecurringForm } from './Compromisos'

export function AddScreen({
  type,
  prefill,
  editing,
  onDone,
  onNext,
  onOpenAccounts,
  onPlanWish,
}: {
  type: AddType
  prefill?: AddPrefill
  editing?: Transaction
  onDone: () => void
  onNext: (type: AddType, prefill: AddPrefill) => void
  onOpenAccounts: () => void
  onPlanWish: (prefill: AddPrefill) => void
}) {
  const data = useMoneyData()
  const [bridge, setBridge] = useState(false)
  const label = type === 'expense' && editing && editing.amount < 0 ? 'Reembolso' : addLabel(type)
  const formProps = { data, onDone, onNext, onOpenAccounts, onPlanWish, prefill, editing }
  const title = editing ? `Editar ${label.toLowerCase()}` : prefill?.notes ? `${label} · ${prefill.notes}` : label

  return (
    <div className="stage-grid stage-grid--single">
      <div className="stage-main stage-narrow">
        <StageHeader title={title} aiBridge={!editing && type === 'expense'} onAi={() => setBridge(true)} />
        <Panel title={bridge ? 'Guanabana IA' : 'Registro'}>
          {!data.loaded ? null : bridge ? (
            <AiBridge task="parse_receipt" data={data} onClose={() => setBridge(false)} onDone={onDone} />
          ) : (
            <>
              {type === 'expense' && <ExpenseForm {...formProps} />}
              {type === 'income' && <IncomeForm {...formProps} />}
              {type === 'transfer' && <TransferForm {...formProps} />}
              {type === 'cc_payment' && <CcPaymentForm {...formProps} />}
              {type === 'savings_rule' &&
                (prefill?.savings_rule_id ? <CalendarRuleForm {...formProps} /> : <IncomeRuleForm {...formProps} />)}
              {type === 'loan' && <LoanForm data={data} onDone={onDone} />}
              {type === 'refund' && <ExpenseForm {...formProps} refundMode />}
              {type === 'recurring' && <RecurringForm kind="bill" data={data} prefill={prefill} onDone={onDone} onPlanWish={onPlanWish} />}
              {type === 'payday' && <RecurringForm kind="income" data={data} onDone={onDone} />}
              {type === 'bucket' && <BucketForm data={data} onDone={onDone} onCreated={onDone} />}
            </>
          )}
        </Panel>
      </div>
    </div>
  )
}
