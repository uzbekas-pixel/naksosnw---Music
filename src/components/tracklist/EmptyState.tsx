import type { ReactNode } from 'react'
import { NoteIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import type { LoadStatus } from '@/store/library'

/**
 * Structured dark-glass empty state: a subtle icon badge, a clear title, an optional body and
 * optional action links/buttons. Shared by every library, playlist and search surface so empty
 * views read as deliberate cards instead of loose floating text.
 */
export function EmptyState({
  title,
  body,
  icon,
  action,
  compact = false,
  className = '',
}: {
  title: string
  body?: string
  icon?: ReactNode
  action?: ReactNode
  compact?: boolean
  className?: string
}) {
  return (
    <div className={`${compact ? 'py-2' : 'py-3 sm:py-5'} ${className}`}>
      <div
        role={body || action ? undefined : 'note'}
        className={`mx-auto flex w-full max-w-md min-w-0 flex-col items-center rounded-2xl border border-line/70 bg-raised/50 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_18px_50px_-34px_rgba(0,0,0,0.9)] backdrop-blur-md ${
          compact ? 'px-4 py-5' : 'px-5 py-7 sm:px-7 sm:py-9'
        }`}
      >
        <span
          aria-hidden="true"
          className={`grid shrink-0 place-items-center rounded-2xl border border-accent/20 bg-accent/10 text-accent ${
            compact ? 'h-10 w-10' : 'h-12 w-12'
          }`}
        >
          {icon ?? <NoteIcon size={compact ? 18 : 20} />}
        </span>
        <p className={`mt-3.5 text-balance font-semibold text-fg ${compact ? 'text-sm' : 'text-sm sm:text-base'}`}>
          {title}
        </p>
        {body && (
          <p className="mt-1.5 max-w-sm text-balance text-xs leading-relaxed text-dim sm:text-sm">{body}</p>
        )}
        {action && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>}
      </div>
    </div>
  )
}

/** Centered spinner with an optional label — a view's placeholder while its data is in flight. */
export function LoadingState({ label }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center gap-3 py-16">
      <span
        aria-hidden="true"
        className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none"
      />
      {label && <p className="text-sm text-dim">{label}</p>}
    </div>
  )
}

/**
 * Placeholder for a view that reads the library. A hard refresh or a cold PWA start can mount a
 * detail view before library.json resolves, so this shows a spinner instead of the view's own
 * "not found" state — which would otherwise flash on the first frame — and a short line if the
 * fetch failed outright.
 */
export function LibraryPending({ status }: { status: LoadStatus }) {
  const t = useT()
  if (status === 'error') return <EmptyState title={t('library.error.short')} />
  return <LoadingState label={t('library.loading')} />
}
