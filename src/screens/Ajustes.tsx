import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import {
  downloadBackup,
  ensurePersistence,
  lastBackupAt,
  PassphraseRequiredError,
  readBackupFile,
  restoreBackup,
  restorePoint,
  undoRestore,
  type Backup,
  type StorageStatus,
} from '../db/backup'
import { repairBalances } from '../db/migrations'
import { findBalanceDrift } from '../lib/balanceCheck'
import { derivesBalance } from '../lib/buckets'
import { formatMoney } from '../lib/format'
import { CategoryManager } from '../components/CategoryManager'
import { AmountField, ChoiceField, FieldError, FieldNote, FormActions, TextField } from '../components/fields'
import { FooterHint, Panel } from '../components/hud'
import { StageHeader } from '../components/StageHeader'
import { updateSettings } from '../db/buckets'
import type { Settings } from '../db/types'
import { useMoneyData, type MoneyData } from '../db/useMoneyData'
import { moneyInput, parseAmount, parseMoney } from '../lib/parseAmount'

const text = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value))

function SettingsForm({ settings }: { settings: Settings }) {
  const [buffer, setBuffer] = useState(moneyInput(settings.buffer_mxn))
  const [retirement, setRetirement] = useState(text(Math.round(settings.second_income_rule.retirement_pct * 1000) / 10))
  const [travel, setTravel] = useState(moneyInput(settings.second_income_rule.travel_mxn))
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const bufferValue = parseMoney(buffer || '0')
    const retirementValue = parseAmount(retirement || '0')
    const travelValue = parseMoney(travel || '0')
    if (bufferValue === null || bufferValue < 0) return setError('El colchón no puede ser negativo.')
    if (retirementValue === null || retirementValue < 0 || retirementValue > 100) return setError('El porcentaje de retiro va de 0 a 100.')
    if (travelValue === null || travelValue < 0) return setError('Revisa el monto de viajes.')

    setSaving(true)
    try {
      await updateSettings(settings, {
        buffer_mxn: bufferValue,
        second_income_rule: { retirement_pct: retirementValue / 100, travel_mxn: travelValue },
      })
      setSaved(true)
      setError(null)
    } catch {
      setError('No se pudo guardar. Intenta de nuevo.')
    }
    setSaving(false)
  }

  const touch = (setter: (value: string) => void) => (value: string) => {
    setter(value)
    setSaved(false)
    setError(null)
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <p className="field-label">Disponible real</p>
      <AmountField label="Colchón (MXN)" value={buffer} onChange={touch(setBuffer)} />
      <FieldNote>El colchón se descuenta siempre de tu Disponible real.</FieldNote>

      <p className="field-label">Regla del segundo ingreso</p>
      <div className="field-row">
        <TextField label="Retiro (% del ingreso)" value={retirement} onChange={touch(setRetirement)} inputMode="decimal" placeholder="20" mono />
        <AmountField label="Viajes (MXN)" value={travel} onChange={touch(setTravel)} />
      </div>
      <FieldNote>La regla del primer ingreso manda lo que sobra del ingreso anterior a Emergencia.</FieldNote>

      {error && <FieldError>{error}</FieldError>}
      {saved && <FieldNote>Guardado.</FieldNote>}
      <FormActions submitLabel="Guardar ajustes" saving={saving} />
    </form>
  )
}

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

const MIN_PASSPHRASE = 8

function BackupPanel() {
  const [status, setStatus] = useState<StorageStatus | null>(null)
  const [last, setLast] = useState(lastBackupAt)
  const [pending, setPending] = useState<Backup | null>(null)
  const [locked, setLocked] = useState<string | null>(null)
  const [unlock, setUnlock] = useState('')
  const [protect, setProtect] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [confirmPassphrase, setConfirmPassphrase] = useState('')
  const [undoAvailable, setUndoAvailable] = useState(false)
  const [confirmingUndo, setConfirmingUndo] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    ensurePersistence()
      .then((next) => active && setStatus(next))
      .catch(() => undefined)
    restorePoint()
      .then((point) => active && setUndoAvailable(point !== null))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  async function exportNow() {
    if (protect) {
      if (passphrase.length < MIN_PASSPHRASE) return setError(`La contraseña necesita al menos ${MIN_PASSPHRASE} caracteres.`)
      if (passphrase !== confirmPassphrase) return setError('Las contraseñas no coinciden.')
    }
    setBusy(true)
    setError(null)
    try {
      await downloadBackup(protect ? passphrase : undefined)
      setLast(lastBackupAt())
      setPassphrase('')
      setConfirmPassphrase('')
      setMessage(
        protect
          ? 'Respaldo con contraseña descargado. Sin la contraseña no se puede abrir: guárdala aparte.'
          : 'Respaldo descargado. Guárdalo fuera del navegador (Drive, correo, etc.).',
      )
    } catch {
      setError('No se pudo crear el respaldo.')
    }
    setBusy(false)
  }

  async function open(text: string, secret?: string) {
    try {
      setPending(await readBackupFile(text, secret))
      setLocked(null)
      setUnlock('')
      setError(null)
    } catch (reason) {
      if (reason instanceof PassphraseRequiredError) {
        setLocked(text)
        setError(null)
        return
      }
      setError(reason instanceof Error ? reason.message : 'No se pudo leer el archivo.')
    }
  }

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setMessage(null)
    setBusy(true)
    await open(await file.text())
    setBusy(false)
  }

  async function submitUnlock(event: FormEvent) {
    event.preventDefault()
    if (!locked) return
    setBusy(true)
    await open(locked, unlock)
    setBusy(false)
  }

  async function confirmRestore() {
    if (!pending) return
    setBusy(true)
    try {
      await restoreBackup(pending)
      setUndoAvailable(true)
      setMessage('Respaldo restaurado. Si no era lo que esperabas, puedes deshacerlo.')
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error && reason.message.startsWith('El respaldo') ? reason.message : 'No se pudo restaurar. Tus datos actuales no cambiaron.')
    }
    setPending(null)
    setBusy(false)
  }

  async function confirmUndo() {
    setBusy(true)
    try {
      await undoRestore()
      setMessage('Se recuperaron los datos de antes de restaurar.')
      setError(null)
    } catch {
      setError('No se pudo deshacer. Tus datos actuales no cambiaron.')
    }
    setConfirmingUndo(false)
    setBusy(false)
  }

  const persistNote =
    status?.persisted === true
      ? 'El navegador marcó tus datos como persistentes.'
      : status?.persisted === false
        ? 'El navegador puede borrar tus datos si falta espacio o si limpias los datos del sitio. Instala la app y descarga respaldos seguido.'
        : null

  return (
    <div className="form">
      {persistNote && <FieldNote>{persistNote}</FieldNote>}
      {status?.usage != null && status.quota != null && (
        <FieldNote>
          Uso: {megabytes(status.usage)} de {megabytes(status.quota)}
        </FieldNote>
      )}
      <FieldNote>Último respaldo: {last ? new Date(last).toLocaleString('es-MX') : 'nunca'}</FieldNote>

      {pending ? (
        <>
          <FieldError>
            Esto reemplaza todos tus datos actuales con el respaldo del {new Date(pending.exported_at).toLocaleString('es-MX')}. Tus datos de ahora
            se guardan para poder deshacerlo.
          </FieldError>
          <div className="verb-row">
            <button type="button" className="verb-button verb-primary" disabled={busy} onClick={() => void confirmRestore()}>
              Restaurar
            </button>
            <button type="button" className="verb-button" onClick={() => setPending(null)}>
              Cancelar
            </button>
          </div>
        </>
      ) : locked ? (
        <form className="form" onSubmit={(event) => void submitUnlock(event)} noValidate>
          <TextField label="Contraseña del respaldo" type="password" value={unlock} onChange={setUnlock} autoFocus />
          <div className="verb-row">
            <button type="submit" className="verb-button verb-primary" disabled={busy || unlock === ''}>
              Abrir respaldo
            </button>
            <button type="button" className="verb-button" onClick={() => setLocked(null)}>
              Cancelar
            </button>
          </div>
        </form>
      ) : confirmingUndo ? (
        <>
          <FieldError>Esto reemplaza tus datos actuales con los que tenías antes de la última restauración.</FieldError>
          <div className="verb-row">
            <button type="button" className="verb-button verb-primary" disabled={busy} onClick={() => void confirmUndo()}>
              Deshacer restauración
            </button>
            <button type="button" className="verb-button" onClick={() => setConfirmingUndo(false)}>
              Cancelar
            </button>
          </div>
        </>
      ) : (
        <>
          <ChoiceField
            label="Proteger con contraseña"
            value={protect ? 'yes' : 'no'}
            onChange={(value) => setProtect(value === 'yes')}
            options={[
              { value: 'no', label: 'No' },
              { value: 'yes', label: 'Sí' },
            ]}
          />
          {protect && (
            <div className="field-row">
              <TextField label="Contraseña" type="password" value={passphrase} onChange={setPassphrase} />
              <TextField label="Repite la contraseña" type="password" value={confirmPassphrase} onChange={setConfirmPassphrase} />
            </div>
          )}
          <div className="verb-row">
            <button type="button" className="verb-button verb-primary" disabled={busy} onClick={() => void exportNow()}>
              Descargar respaldo
            </button>
            <label className="verb-button">
              Restaurar respaldo
              <input type="file" accept="application/json,.json,.guanabana" hidden onChange={(event) => void pickFile(event)} />
            </label>
            {undoAvailable && (
              <button type="button" className="verb-button" disabled={busy} onClick={() => setConfirmingUndo(true)}>
                Deshacer restauración
              </button>
            )}
          </div>
        </>
      )}

      {error && <FieldError>{error}</FieldError>}
      {message && <FieldNote>{message}</FieldNote>}
    </div>
  )
}

const BALANCE_STORE_LABEL = { accounts: 'Cuenta', credit_cards: 'Tarjeta' } as const

/** Compares each stored balance with opening plus movements. Fixing is per the user's confirmation, never automatic. */
function BalanceCheckPanel({ data }: { data: MoneyData }) {
  // Accounts whose balance is the sum of their apartados have no stored balance to check.
  const drifts = findBalanceDrift(data.accounts.filter((a) => !derivesBalance(a, data.buckets)), data.cards, data.transactions)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const money = (value: number) => formatMoney(value, 'MXN')

  async function repair() {
    setBusy(true)
    try {
      const fixed = await repairBalances(drifts)
      setMessage(fixed === drifts.length ? 'Saldos corregidos.' : 'Algunos saldos cambiaron mientras revisabas. Revisa de nuevo.')
    } catch {
      setMessage('No se pudieron corregir los saldos.')
    }
    setBusy(false)
  }

  if (drifts.length === 0) {
    return <FooterHint>{message ?? 'Los saldos coinciden con tus movimientos.'}</FooterHint>
  }

  return (
    <div className="form">
      <FieldNote>Estos saldos no coinciden con el saldo inicial más tus movimientos.</FieldNote>
      <div className="roster-fit">
        <table className="roster roster-stack">
          <tbody>
            {drifts.map((drift) => (
              <tr key={`${drift.store}:${drift.uuid}`}>
                <td className="roster-title">{`${BALANCE_STORE_LABEL[drift.store]} · ${drift.name}`}</td>
                <td className="num mono" data-label="Guardado">
                  {money(drift.stored)}
                </td>
                <td className="num mono" data-label="Según movimientos">
                  {money(drift.expected)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="verb-row">
        <button type="button" className="verb-button verb-primary" disabled={busy} onClick={() => void repair()}>
          Usar saldo según movimientos
        </button>
      </div>
      {message && <FieldNote>{message}</FieldNote>}
    </div>
  )
}

export function Ajustes() {
  const data = useMoneyData()
  const { loaded, settings } = data
  if (!loaded) return null

  return (
    <div className="stage-grid stage-grid--single">
      <div className="stage-main stage-narrow">
        <StageHeader title="Ajustes" />
        <Panel title="Ajustes">
          {settings ? <SettingsForm key={settings.updated_at} settings={settings} /> : <FooterHint>Los ajustes se están preparando.</FooterHint>}
        </Panel>
        <Panel title="Categorías">
          <CategoryManager data={data} />
        </Panel>
        <Panel title="Respaldo">
          <BackupPanel />
        </Panel>
        <Panel title="Revisión de saldos">
          <BalanceCheckPanel data={data} />
        </Panel>
        <FooterHint>Todo se guarda solo en este dispositivo.</FooterHint>
      </div>
    </div>
  )
}
