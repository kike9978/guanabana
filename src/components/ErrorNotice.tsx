import { Component, type ErrorInfo, type ReactNode } from 'react'
import { clearError, useReportedError } from '../app/errors'

export function ErrorNotice() {
  const message = useReportedError()
  if (!message) return null
  return (
    <div className="error-strip" role="alert">
      <span>{message}</span>
      <button type="button" className="panel-verb" onClick={clearError}>
        Cerrar
      </button>
    </div>
  )
}

/** A screen that throws while rendering shows a way back instead of a blank app. Data is never touched here. */
export class StageErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { failed: boolean; key: string }) {
    return props.resetKey === state.key ? null : { failed: false, key: props.resetKey }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="error-strip" role="alert">
        <span>Esta pantalla no se pudo mostrar. Tus datos no cambiaron. Elige otra sección o recarga la app.</span>
        <button type="button" className="panel-verb" onClick={() => location.reload()}>
          Recargar
        </button>
      </div>
    )
  }
}
