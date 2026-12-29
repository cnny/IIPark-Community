import { Component, type ErrorInfo, type ReactNode } from 'react'
import { subscribeLanguage, t } from '../state/i18n.js'
import { ipcMessage } from '../state/store.js'
import { DialogLayer } from './DialogLayer.js'

export interface SurfaceErrorBoundaryProps {
  children: ReactNode
  /** Optional heading shown in the isolated error fallback. */
  title?: string
  /** Changing resetKey automatically clears a previously captured error. */
  resetKey?: unknown
  /**
   * - 'dialog': modal overlay isolating a failed dialog or modal surface
   * - 'inline': inline fallback card isolating a failed side drawer/panel
   * - 'silent': isolates a background/headless surface without blanking the campus
   */
  variant?: 'dialog' | 'inline' | 'silent'
  /** Optional close handler for modals and drawers. */
  onClose?: () => void
  /** Optional error callback for logging or cleanup. */
  onError?: (error: Error, info: ErrorInfo) => void
}

interface SurfaceErrorBoundaryState {
  error: Error | null
}

export class SurfaceErrorBoundary extends Component<SurfaceErrorBoundaryProps, SurfaceErrorBoundaryState> {
  state: SurfaceErrorBoundaryState = { error: null }

  private unsubscribe?: () => void

  componentDidMount() {
    this.unsubscribe = subscribeLanguage(() => {
      if (this.state.error) this.forceUpdate()
    })
  }

  componentWillUnmount() {
    this.unsubscribe?.()
  }

  componentDidUpdate(prevProps: SurfaceErrorBoundaryProps) {
    if (this.state.error && !Object.is(prevProps.resetKey, this.props.resetKey)) {
      this.setState({ error: null })
    }
  }

  static getDerivedStateFromError(error: Error): SurfaceErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info)
  }

  private recover = () => {
    this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    const { variant = 'inline', title, onClose } = this.props
    if (variant === 'silent') return null

    const heading = title || t('app.loadingError')
    const detail = ipcMessage(error) || t('common.unknown')
    const card = (
      <section className="iipark-dialog" role="alertdialog" aria-modal={variant === 'dialog' || undefined} aria-label={heading}>
        <div className="iipark-dialog-head">
          <h2 dir="auto">{heading}</h2>
          {onClose && (
            <button type="button" className="close" aria-label={t('common.close')} onClick={onClose}>
              ×
            </button>
          )}
        </div>
        <div className="iipark-dialog-body">
          <p className="danger" dir="auto" style={{ margin: 0, fontSize: 13, overflowWrap: 'anywhere' }}>{detail}</p>
        </div>
        <div className="iipark-dialog-foot">
          <button type="button" className="primary small" onClick={this.recover}>
            {t('app.recover')}
          </button>
          {onClose && (
            <button type="button" className="small" onClick={onClose}>
              {t('common.close')}
            </button>
          )}
        </div>
      </section>
    )

    if (variant === 'dialog') {
      return (
        <DialogLayer
          className="iipark-backdrop"
          onMouseDown={e => { if (onClose && e.target === e.currentTarget) onClose() }}
          onKeyDown={e => {
            if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing && onClose) {
              e.preventDefault()
              onClose()
            }
          }}
        >
          {card}
        </DialogLayer>
      )
    }

    return <div className="surface-error-fallback" role="region" aria-label={heading}>{card}</div>
  }
}
