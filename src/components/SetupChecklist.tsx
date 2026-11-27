import type { SetupStep, SetupStepId } from '../lib/setup'
import { FooterHint, Panel } from './hud'

/** First-run guide on Inicio: each step opens where it is done, optional ones can be marked “No aplica”. */
export function SetupChecklist({
  steps,
  onOpen,
  onSkip,
  onHide,
}: {
  steps: SetupStep[]
  onOpen: (id: SetupStepId) => void
  onSkip: (id: SetupStepId) => void
  onHide: () => void
}) {
  const done = steps.filter((step) => step.done).length
  const next = steps.find((step) => !step.done)

  return (
    <Panel
      title="Para empezar"
      aside={
        <button type="button" className="panel-verb" onClick={onHide}>
          Ocultar
        </button>
      }
    >
      <table className="roster setup-list">
        <tbody>
          {steps.map((step) => (
            <tr key={step.id} className={step.done ? 'dim' : undefined}>
              <td className="mono" aria-label={step.done ? 'Listo' : 'Pendiente'}>
                {step.done ? '✓' : '·'}
              </td>
              <td className="roster-title">
                {step.label}
                <span className="row-sub">{step.skipped ? 'No aplica' : step.done ? 'Listo' : step.hint}</span>
              </td>
              <td className="row-actions">
                {!step.done && (
                  <span className="panel-verbs">
                    <button type="button" className={`panel-verb${step === next ? ' text-cyan' : ''}`} onClick={() => onOpen(step.id)}>
                      {step.id === 'backup' ? 'Respaldar' : 'Agregar'}
                    </button>
                    {step.optional && (
                      <button type="button" className="panel-verb" onClick={() => onSkip(step.id)}>
                        No aplica
                      </button>
                    )}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <FooterHint>{`${done} de ${steps.length} listos. Con todo esto, Disponible real deja de ser un estimado.`}</FooterHint>
    </Panel>
  )
}
