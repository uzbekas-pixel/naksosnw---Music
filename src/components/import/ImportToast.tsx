import { Toast, ToastViewport } from '@/components/ui/Toast'
import { useT } from '@/lib/i18n'
import { useLocalTracks } from '@/store/localTracks'

/**
 * Playback and import notices share the app's unified toast. Import progress keeps its cancel
 * action and progress line; finished notices map their tone to success / warning / error and
 * auto-dismiss with a countdown the shared Toast cleans up on unmount.
 */
export function ImportToast() {
  const t = useT()
  const importing = useLocalTracks((s) => s.importing)
  const notice = useLocalTracks((s) => s.notice)

  if (!importing && !notice) return null

  if (importing) {
    return (
      <ToastViewport>
        <Toast
          key="importing"
          tone="info"
          actionLabel={t('import.cancel')}
          onAction={() => useLocalTracks.getState().cancelImport()}
        >
          <div className="min-w-0">
            <p className="tnum font-mono text-[10px] uppercase tracking-[0.18em] text-accent">
              {t('import.adding', { done: Math.min(importing.done + 1, importing.total), total: importing.total })}
            </p>
            <p className="mt-0.5 truncate text-[13px] text-fg">{importing.current}</p>
            <div className="mt-2 h-[2px] overflow-hidden rounded-full bg-line">
              <div
                className="h-full origin-left bg-accent transition-[width] duration-200 motion-reduce:transition-none"
                style={{ width: `${(importing.done / importing.total) * 100}%` }}
              />
            </div>
          </div>
        </Toast>
      </ToastViewport>
    )
  }

  if (!notice) return null
  const tone = notice.tone === 'ok' ? 'success' : notice.tone === 'warn' ? 'warning' : 'error'
  const duration = notice.tone === 'ok' ? 5000 : 10000

  return (
    <ToastViewport>
      <Toast
        key={notice.id}
        tone={tone}
        duration={duration}
        dismissLabel={t('action.dismiss')}
        onDismiss={() => useLocalTracks.getState().dismissNotice()}
      >
        <div className="min-w-0">
          <p className="break-words">{notice.message}</p>
          {notice.details.map((detail) => (
            <p key={detail} className="mt-1 min-w-0 truncate text-[11px] font-normal text-dim">
              {detail}
            </p>
          ))}
        </div>
      </Toast>
    </ToastViewport>
  )
}
