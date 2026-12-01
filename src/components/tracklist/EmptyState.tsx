import { useT } from '@/lib/i18n'
import type { LoadStatus } from '@/store/library'

export function EmptyState({ title, body }: { title: string; body?: string }) {
  return (
    <div className="py-16">
      <p className="text-sm text-fg">{title}</p>
      {body && <p className="mt-1 text-sm text-dim">{body}</p>}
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
