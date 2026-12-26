import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useT } from '@/lib/i18n'

interface BoundaryProps {
  children: ReactNode
  title: string
  body: string
  retryLabel: string
  reloadLabel: string
}

interface BoundaryState {
  failed: boolean
}

/**
 * Catches a render exception in its subtree and shows a small localized fallback instead of a
 * blank page. "Try again" remounts the subtree (it may also clear a transient state error);
 * "Reload" reloads the whole page as the final recovery step.
 */
class Boundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ui] render error', error, info.componentStack)
  }

  private retry = () => {
    this.setState({ failed: false })
  }

  private reload = () => {
    window.location.reload()
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    const { title, body, retryLabel, reloadLabel } = this.props
    return (
      <div role="alert" className="grid min-h-[60dvh] place-items-center p-6">
        <div className="hairline w-full max-w-sm rounded-2xl bg-raised p-6 text-center text-fg shadow-float">
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-dim">{body}</p>
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={this.retry}
              className="h-10 w-full rounded-xl bg-accent text-sm font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              {retryLabel}
            </button>
            <button
              type="button"
              onClick={this.reload}
              className="h-10 w-full rounded-xl border border-line bg-raised-2 text-sm font-medium text-fg transition-colors hover:border-accent/60 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              {reloadLabel}
            </button>
          </div>
        </div>
      </div>
    )
  }
}

/**
 * Localized error boundary. Pass `resetKey` (e.g. the route key) to clear a caught render error
 * automatically when the user navigates somewhere else.
 */
export function ErrorBoundary({
  children,
  resetKey,
}: {
  children: ReactNode
  resetKey?: string | number
}) {
  const t = useT()
  return (
    <Boundary
      key={resetKey}
      title={t('error.title')}
      body={t('error.body')}
      retryLabel={t('error.tryAgain')}
      reloadLabel={t('error.reload')}
    >
      {children}
    </Boundary>
  )
}
