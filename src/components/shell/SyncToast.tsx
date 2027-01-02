import { Toast, ToastViewport } from '@/components/ui/Toast'
import { useT } from '@/lib/i18n'
import { useCloudSyncStatus } from '@/services/cloudSync'

/**
 * Small notice shown when cloud saves keep failing after a retry, so the user knows their latest
 * edits are still only on this device. It clears itself once a later sync succeeds.
 */
export function SyncToast() {
  const t = useT()
  const error = useCloudSyncStatus((s) => s.error)
  const dismissed = useCloudSyncStatus((s) => s.dismissed)

  if (!error || dismissed) return null

  // Sit above the import toast (same corner) so the two never overlap.
  return (
    <ToastViewport stacked>
      <Toast tone="error" onDismiss={() => useCloudSyncStatus.getState().dismiss()}>
        {t('sync.error')}
      </Toast>
    </ToastViewport>
  )
}
