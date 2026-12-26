import { useEffect } from 'react'
import { CloseIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { useLocalTracks } from '@/store/localTracks'
import { usePlayer } from '@/store/player'

export function ImportToast() {
  const t = useT()
  const importing = useLocalTracks((s) => s.importing)
  const notice = useLocalTracks((s) => s.notice)
  const hasTrack = usePlayer((s) => s.current !== null)

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => useLocalTracks.getState().dismissNotice(), notice.tone === 'ok' ? 5000 : 10000)
    return () => window.clearTimeout(timer)
  }, [notice])

  if (!importing && !notice) return null

  const bottom = hasTrack
    ? 'bottom-[calc(var(--spacing-player)+var(--spacing-nav)+env(safe-area-inset-bottom)+0.75rem)]'
    : 'bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+0.75rem)]'

  return (
    <div role="status" aria-live="polite" className={`fixed inset-x-3 z-40 md:inset-x-auto md:right-6 md:w-80 ${bottom}`}>
      <div className="hairline rounded-md bg-raised p-3 md:shadow-float">
        {importing ? (
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="tnum font-mono text-[11px] uppercase tracking-[0.18em] text-accent">
                {t('import.adding', { done: Math.min(importing.done + 1, importing.total), total: importing.total })}
              </p>
              <p className="mt-1 truncate text-sm text-fg">{importing.current}</p>
              <div className="mt-3 h-[2px] bg-line">
                <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${(importing.done / importing.total) * 100}%` }} />
              </div>
            </div>
            <button
              type="button"
              aria-label={t('import.cancel')}
              title={t('import.cancel')}
              onClick={() => useLocalTracks.getState().cancelImport()}
              className="grid h-6 w-6 shrink-0 place-items-center text-dim hover:text-fg"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        ) : (
          notice && (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className={`text-sm ${notice.tone === 'error' ? 'text-fg' : 'text-accent'}`}>{notice.message}</p>
                {notice.details.map((d) => (
                  <p key={d} className="mt-1 truncate text-xs text-dim">{d}</p>
                ))}
              </div>
              <button
                type="button"
                aria-label={t('action.dismiss')}
                onClick={() => useLocalTracks.getState().dismissNotice()}
                className="grid h-6 w-6 shrink-0 place-items-center text-dim hover:text-fg"
              >
                <CloseIcon size={14} />
              </button>
            </div>  
          )
        )}
      </div>
    </div>
  )
}