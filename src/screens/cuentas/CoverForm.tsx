import { useState, type FormEvent } from 'react'
import { FieldError, FieldNote, FormActions } from '../../components/fields'
import { reconcileBalance } from '../../db/accounts'
import type { Account } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { bucketsInAccount } from '../../lib/buckets'
import { roundMoney } from '../../lib/money'
import { money, realAvailableWith } from './shared'

export function CoverForm({ data, account, onDone }: { data: MoneyData; account: Account; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const held = roundMoney(bucketsInAccount(account.uuid, data.buckets, data.bucketMoves).reduce((sum, row) => sum + row.balance, 0))
  const gap = roundMoney(held - account.current_balance)
  const impact = roundMoney(realAvailableWith(data, account, held) - realAvailableWith(data, account, account.current_balance))

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try {
      await reconcileBalance({ account }, held)
      onDone()
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="stat-list">
        <div className="readout">
          <span className="dim">{`Saldo de ${account.name}`}</span>
          <span className="mono">{money(account.current_balance)}</span>
        </div>
        <div className="readout">
          <span className="dim">Suma de tus apartados</span>
          <span className="mono">{money(held)}</span>
        </div>
        <div className="dossier-total">
          <span>Ajuste</span>
          <span className="mono text-amber">{`+${money(gap)}`}</span>
        </div>
        <div className="readout">
          <span className="dim">Cambio en Disponible real</span>
          <span className="mono">{impact === 0 ? 'Sin cambio' : `${impact > 0 ? '+' : ''}${money(impact)}`}</span>
        </div>
      </div>
      <FieldNote>{`${account.name} queda en ${money(held)}, lo que suman tus apartados. Tus otras cuentas no cambian. Se registra como un ajuste que puedes eliminar después.`}</FieldNote>
      {error && <FieldError>{error}</FieldError>}
      <FormActions submitLabel="Registrar ajuste" saving={saving} onCancel={onDone} />
    </form>
  )
}
