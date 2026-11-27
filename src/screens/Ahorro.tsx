import { useState } from 'react'
import { useDossierSheet } from '../components/mobile'
import type { AddPrefill, AddType, SubScreen } from '../app/navigation'
import { FooterHint, GradeCard, Panel } from '../components/hud'
import { StageHeader } from '../components/StageHeader'
import { setBucketArchived } from '../db/buckets'
import { useMoneyData } from '../db/useMoneyData'
import { bucketBalance, openingBalance } from '../lib/buckets'
import { roundMoney } from '../lib/money'
import { BucketDossier } from './ahorro/BucketDossier'
import { BucketForm } from './ahorro/BucketForm'
import { RulesPanel } from './ahorro/RulesPanel'
import { money, NEW_BUCKET } from './ahorro/shared'

export function Ahorro({
  onOpenScreen,
  onAdd,
}: {
  onOpenScreen: (screen: SubScreen) => void
  onAdd: (type: AddType, prefill?: AddPrefill) => void
}) {
  const data = useMoneyData()
  const [selected, setSelected] = useState<string | null>(null)
  const dossierRef = useDossierSheet(selected, () => setSelected(null))
  if (!data.loaded) return null

  const active = data.buckets.filter((bucket) => !bucket.archived)
  const archived = data.buckets.filter((bucket) => bucket.archived)
  const selectedBucket = active.find((bucket) => bucket.uuid === selected)
  const creating = selected === NEW_BUCKET
  const total = roundMoney(active.reduce((sum, bucket) => sum + bucketBalance(bucket, data.bucketMoves), 0))
  const openingTotal = roundMoney(active.reduce((sum, bucket) => sum + Math.max(0, openingBalance(bucket.uuid, data.bucketMoves)), 0))

  return (
    <div className={`stage-grid${selectedBucket || creating ? '' : ' stage-grid--single'}`}>
      <div className="stage-main">
        <StageHeader title="Ahorro" share />
        <div className="verb-row">
          <button type="button" className="verb-button" onClick={() => setSelected(NEW_BUCKET)}>
            <span className="key-glyph">N</span>
            Nuevo apartado
          </button>
          <button type="button" className="verb-button" onClick={() => onOpenScreen('settings')}>
            <span className="key-glyph">S</span>
            Ajustes
          </button>
        </div>
        <div className="grade-row">
          {active.map((bucket, index) => {
            const balance = bucketBalance(bucket, data.bucketMoves)
            const hasTarget = bucket.target !== null && bucket.target > 0
            return (
              <GradeCard
                key={bucket.uuid}
                grade={`Apartado ${index + 1}`}
                title={bucket.name}
                value={money(balance)}
                meta={hasTarget ? `Meta ${money(bucket.target!)}` : 'Sin meta'}
                progress={hasTarget ? balance / bucket.target! : undefined}
                tone={balance > 0 ? 'safe' : 'empty'}
                selected={bucket.uuid === selected}
                onSelect={() => setSelected(bucket.uuid === selected ? null : bucket.uuid)}
              />
            )
          })}
        </div>
        <FooterHint>
          {total > 0
            ? `Tienes ${money(total)} apartados.${openingTotal > 0 ? ` ${money(openingTotal)} no están en tus cuentas.` : ''} Lo reservado en banco o efectivo ya no cuenta como disponible.`
            : 'Tus apartados se llenan a mano o con las reglas del primer y segundo ingreso.'}
        </FooterHint>
        <RulesPanel data={data} onAdd={onAdd} />
        {archived.length > 0 && (
          <Panel title="Archivados">
            <table className="roster">
              <tbody>
                {archived.map((bucket) => (
                  <tr key={bucket.uuid}>
                    <td>{bucket.name}</td>
                    <td className="num">
                      <button type="button" className="panel-verb" onClick={() => void setBucketArchived(bucket, false)}>
                        Restaurar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </div>
      {creating && (
        <aside ref={dossierRef} className="dossier dossier-sheet" tabIndex={-1} aria-label="Nuevo apartado">
          <Panel title="Nuevo apartado">
            <BucketForm data={data} onDone={() => setSelected(null)} onCreated={(bucket) => setSelected(bucket.uuid)} />
          </Panel>
        </aside>
      )}
      {selectedBucket && (
        <aside ref={dossierRef} className="dossier dossier-sheet" tabIndex={-1} aria-label={selectedBucket.name}>
          <BucketDossier key={selectedBucket.uuid} bucket={selectedBucket} data={data} onClose={() => setSelected(null)} />
        </aside>
      )}
    </div>
  )
}
