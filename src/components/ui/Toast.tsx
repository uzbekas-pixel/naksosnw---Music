import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CloseIcon } from '@/components/icons'
import { CheckIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'

export type ToastTone = 'success' | 'error' | 'warning' | 'info'

function ToneGlyph({ tone }: { tone: ToastTone }) {
  if (tone === 'success') return <CheckIcon size={12} />
  const path = tone === 'info' ? 'M12 11v6M12 7.5h.01' : 'M12 7.5v5.5M12 16.5h.01'
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

export interface ToastProps {
  tone?: ToastTone
  children: ReactNode
  /** Auto-dismiss delay in ms. The shared timer resets on remount and cancels on unmount. */
  duration?: number
  onDismiss?: () => void
  dismissLabel?: string
  actionLabel?: string
  onAction?: () => void
}

/**
 * Shared toast card: a compact rounded surface with a tone icon, optional action (Undo / Cancel),
 * close button and a thin countdown line. It sizes to its content up to the viewport, wraps long
 * messages safely, enters/exits with transform + opacity and becomes instant under reduced motion.
 */
export function Toast({
  tone = 'info',
  children,
  duration,
  onDismiss,
  dismissLabel,
  actionLabel,
  onAction,
}: ToastProps) {
  const t = useT()
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const exitTimerRef = useRef<number | null>(null)
  const dismissRef = useRef(onDismiss)
  const barRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    dismissRef.current = onDismiss
  }, [onDismiss])

  const close = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null
      dismissRef.current?.()
    }, 170)
  }, [])

  useEffect(
    () => () => {
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    if (!duration || closing) return
    const el = barRef.current
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / duration))
      if (el) el.style.transform = `scaleX(${1 - progress})`
      if (progress < 1) raf = requestAnimationFrame(tick)
      else close()
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [duration, closing, close])

  const handleAction = () => {
    onAction?.()
    close()
  }

  const label = dismissLabel ?? t('action.dismiss')

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
      data-closing={closing ? 'true' : undefined}
      className={`toast-shell toast-enter toast-tone-${tone} pointer-events-auto relative flex min-w-0 max-w-full items-start gap-2.5 overflow-hidden rounded-2xl py-2.5 pl-3 pr-2 text-[13px] font-medium leading-snug text-fg`}
    >
      <span
        aria-hidden="true"
        className="toast-icon mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full"
      >
        <ToneGlyph tone={tone} />
      </span>
      <div className="min-w-0 flex-1 break-words py-[3px] [overflow-wrap:anywhere]">{children}</div>
      {onAction && actionLabel && (
        <button
          type="button"
          onClick={handleAction}
          className="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold text-accent transition-colors hover:bg-accent/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none"
        >
          {actionLabel}
        </button>
      )}
      {onDismiss && (
        <button
          type="button"
          onClick={close}
          aria-label={label}
          title={label}
          className="-mr-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none"
        >
          <CloseIcon size={13} />
        </button>
      )}
      {duration ? (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden">
          <span
            ref={barRef}
            className="block h-full w-full origin-left bg-accent/65"
            style={{ transform: 'scaleX(1)' }}
          />
        </span>
      ) : null}
    </div>
  )
}

/**
 * Fixed toast slot. Sits centered above the mobile bottom navigation / player, and right-aligned
 * on desktop, clearing `env(safe-area-inset-bottom)` and the bottom `PlayerBar`. `thread` keeps a
 * chat toast above the mobile composer; `stacked` raises it above the import toast.
 */
export function ToastViewport({
  children,
  thread = false,
  stacked = false,
}: {
  children: ReactNode
  thread?: boolean
  stacked?: boolean
}) {
  const hasTrack = usePlayer((s) => s.current !== null)
  const desktopBottom = hasTrack
    ? 'md:bottom-[calc(var(--spacing-player)+1.25rem)]'
    : 'md:bottom-5'
  const bottom = thread
    ? `bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] ${desktopBottom}`
    : stacked
      ? hasTrack
        ? 'bottom-[calc(var(--spacing-player)+var(--spacing-nav)+env(safe-area-inset-bottom)+4.75rem)] md:bottom-[calc(var(--spacing-player)+5rem)]'
        : 'bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+4.75rem)] md:bottom-[4.5rem]'
      : hasTrack
        ? 'bottom-[calc(var(--spacing-player)+var(--spacing-nav)+env(safe-area-inset-bottom)+0.75rem)] md:bottom-[calc(var(--spacing-player)+1.25rem)]'
        : 'bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+0.75rem)] md:bottom-5'

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 z-[75] flex justify-center px-3 md:justify-end md:px-6 ${bottom}`}
    >
      <div className="pointer-events-auto flex w-auto max-w-[min(23rem,calc(100vw-1.5rem))] min-w-0 flex-col items-stretch gap-2">
        {children}
      </div>
    </div>
  )
}
