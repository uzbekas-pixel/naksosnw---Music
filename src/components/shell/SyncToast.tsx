import { CloseIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { useCloudSyncStatus } from '@/services/cloudSync'
import { usePlayer } from '@/store/player'

/**
 * Small notice shown when cloud saves keep failing after a retry, so the user knows their latest
 * edits are still only on this device. It clears itself once a later sync succeeds.
 */
export function SyncToast() {
  const t = useT()
  const error = useCloudSyncStatus((s) => s.error)
  const dismissed = useCloudSyncStatus((s) => s.dismissed)
  const hasTrack = usePlayer((s) => s.current !== null)

  if (!error || dismissed) return null

  // Sit above the import toast (same corner) so the two never overlap.
  const bottom = hasTrack
    ? 'bottom-[calc(var(--spacing-player)+var(--spacing-nav)+env(safe-area-inset-bottom)+4.5rem)]'
    : 'bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+4.5rem)]'

  return (
    <div role="alert" className={`fixed inset-x-3 z-40 md:inset-x-auto md:right-6 md:w-80 ${bottom}`}>
      <div className="hairline flex items-start gap-2 rounded-md bg-raised p-3 md:shadow-float">
        <p className="min-w-0 flex-1 text-sm text-fg">{t('sync.error')}</p>
        <button
          type="button"
          aria-label={t('action.dismiss')}
          title={t('action.dismiss')}
          onClick={() => useCloudSyncStatus.getState().dismiss()}
          className="grid h-6 w-6 shrink-0 place-items-center text-dim hover:text-fg"
        >
          <CloseIcon size={14} />
        </button>
      </div>
    </div>
  )
}
