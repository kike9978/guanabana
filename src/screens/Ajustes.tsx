import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { downloadBackup, ensurePersistence, lastBackupAt, parseBackup, restoreBackup, type Backup, type StorageStatus } from '../db/backup'
import { CategoryManager } from '../components/CategoryManager'
import { AmountField, FieldError, FieldNote, FormActions, TextField } from '../components/fields'
import { FooterHint, Panel } from '../components/hud'
import { StageHeader } from '../components/StageHeader'
import { updateSettings } from '../db/buckets'
import type { Settings } from '../db/types'
import { useMoneyData } from '../db/useMoneyData'
import { parseAmount } from '../lib/parseAmount'

const text = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value))

function SettingsForm({ settings }: { settings: Settings }) {
  const [buffer, setBuffer] = useState(text(settings.buffer_mxn))
  const [retirement, setRetirement] = useState(text(Math.round(settings.second_income_rule.retirement_pct * 1000) / 10))
  const [travel, setTravel] = useState(text(settings.second_income_rule.travel_mxn))
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const bufferValue = parseAmount(buffer || '0')
    const retirementValue = parseAmount(retirement || '0')
    const travelValue = parseAmount(travel || '0')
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

function BackupPanel() {
  const [status, setStatus] = useState<StorageStatus | null>(null)
  const [last, setLast] = useState(lastBackupAt)
  const [pending, setPending] = useState<Backup | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    ensurePersistence()
      .then((next) => active && setStatus(next))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  async function exportNow() {
    setBusy(true)
    setError(null)
    try {
      await downloadBackup()
      setLast(lastBackupAt())
      setMessage('Respaldo descargado. Guárdalo fuera del navegador (Drive, correo, etc.).')
    } catch {
      setError('No se pudo crear el respaldo.')
    }
    setBusy(false)
  }

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setMessage(null)
    try {
      setPending(parseBackup(await file.text()))
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo leer el archivo.')
    }
  }

  async function confirmRestore() {
    if (!pending) return
    setBusy(true)
    try {
      await restoreBackup(pending)
      setMessage('Respaldo restaurado.')
      setError(null)
    } catch {
      setError('No se pudo restaurar. Tus datos actuales no cambiaron.')
    }
    setPending(null)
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
            Esto reemplaza todos tus datos actuales con el respaldo del {new Date(pending.exported_at).toLocaleString('es-MX')}.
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
      ) : (
        <div className="verb-row">
          <button type="button" className="verb-button verb-primary" disabled={busy} onClick={() => void exportNow()}>
            Descargar respaldo
          </button>
          <label className="verb-button">
            Restaurar respaldo
            <input type="file" accept="application/json,.json" hidden onChange={(event) => void pickFile(event)} />
          </label>
        </div>
      )}

      {error && <FieldError>{error}</FieldError>}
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
        <FooterHint>Todo se guarda solo en este dispositivo.</FooterHint>
      </div>
    </div>
  )
}
