import { ChoiceField, FieldNote } from '../../components/fields'
import type { Loan, LoanInstallment } from '../../db/types'
import { formatMoney } from '../../lib/format'
import { installmentPaymentPlan, type ExtraMode } from '../../lib/loans'

const MODES: { value: ExtraMode; label: string }[] = [
  { value: 'shorten', label: 'Terminar antes' },
  { value: 'lower', label: 'Bajar la cuota' },
]

const money = (value: number) => formatMoney(value, 'MXN')

/** Says what a different amount does to the installment, and asks how an overpayment lowers the loan. */
export function InstallmentPaymentNote({
  target,
  amount,
  mode,
  onMode,
}: {
  target: { loan: Loan; row: LoanInstallment }
  amount: number | null
  mode: ExtraMode
  onMode: (mode: ExtraMode) => void
}) {
  if (amount === null || amount <= 0) return null
  const plan = installmentPaymentPlan(target.row, amount)
  const borrowed = target.loan.direction === 'borrowed'
  if (plan.kind === 'exact') {
    return <FieldNote>{borrowed ? 'Este pago ya estaba apartado. Al guardarlo, tu Disponible real no cambia.' : 'Se registra el cobro completo de esta cuota.'}</FieldNote>
  }
  if (plan.kind === 'partial') {
    return (
      <FieldNote>
        {`Pago parcial: la cuota de ${money(target.row.amount)} queda en ${money(plan.rest.amount)} por ${borrowed ? 'pagar' : 'cobrar'}, con la misma fecha. ${
          borrowed ? 'Esa parte sigue apartada.' : ''
        } Eliminar este pago regresa la cuota completa.`}
      </FieldNote>
    )
  }
  return (
    <>
      <FieldNote>{`${money(plan.installment)} pagan la cuota y ${money(plan.extra)} se registran como abono extra al préstamo.`}</FieldNote>
      <ChoiceField label="Con el abono extra" value={mode} onChange={onMode} options={MODES} />
    </>
  )
}
