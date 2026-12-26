import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { IconButton } from '@/components/ui/IconButton'
import { Artwork } from '@/components/player/Artwork'
import { useAdminAccess } from '@/lib/adminAccess'
import { compressImage } from '@/lib/image'
import { useT } from '@/lib/i18n'
import { uploadArtistImage } from '@/services/artistOverrides'
import { recordMonitorEvent } from '@/services/monitoring'
import { formatOverrideError, publishTrackOverride } from '@/services/globalOverrides'
import { readOverrides, replaceOverride, setGlobalTrackOverride, type TrackOverride } from '@/services/trackOverrides'
import type { Track } from '@/data/types'

/**
 * Edit a track's title, artist and cover. Writes go into the shared track override store
 * (`track_overrides` + public image storage), so they apply everywhere the track is rendered.
 * Verified admins publish to every user; otherwise the edit stays on this device.
 *
 * Only reachable from the Admin Panel (`/admin`).
 */
export function TrackEditDialog({ track, onClose }: { track: Track; onClose: () => void }) {
  const t = useT()
  const { canPublish } = useAdminAccess()

  const [fields, setFields] = useState(() => {
    const { global, local } = readOverrides(track.id)
    const layer = (canPublish ? global : local) ?? {}
    return {
      title: layer.title ?? '',
      artist: layer.artist ?? '',
      cover: layer.cover ?? '',
    }
  })
  // A freshly picked file is held as a blob until Save uploads it to shared storage.
  const [pendingImage, setPendingImage] = useState<Blob | null>(null)
  const [preview, setPreview] = useState('')
  const [processing, setProcessing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const objectUrlRef = useRef<string | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(true, dialogRef)

  // Escape closes the sheet, matching the backdrop tap.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Release the preview object URL once the dialog goes away.
  useEffect(() => () => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
  }, [])

  const onImageFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setProcessing(true)
    try {
      const blob = await compressImage(file)
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      const objectUrl = URL.createObjectURL(blob)
      objectUrlRef.current = objectUrl
      setPendingImage(blob)
      setPreview(objectUrl)
      setError('')
    } catch (err) {
      recordMonitorEvent({
        type: 'image_upload',
        message: `track cover: ${err instanceof Error ? err.message : String(err)}`,
        trackId: track.id,
        title: track.title,
        artist: track.artist,
      })
      setError(t('import.imageFailed'))
    } finally {
      setProcessing(false)
    }
  }

  const onSave = async () => {
    const override: TrackOverride = {}
    if (fields.title.trim()) override.title = fields.title.trim()
    if (fields.artist.trim()) override.artist = fields.artist.trim()
    setSaving(true)
    try {
      // A picked file is uploaded to shared storage first; the override then holds a durable public
      // URL instead of a device-local data URL. A failed upload stops the save.
      if (pendingImage) {
        override.cover = await uploadArtistImage(track.id, pendingImage)
      } else if (fields.cover.trim()) {
        override.cover = fields.cover.trim()
      }
      const next = override.title || override.artist || override.cover ? override : null
      if (canPublish) {
        await publishTrackOverride(track.id, next)
        setGlobalTrackOverride(track.id, next)
      } else {
        replaceOverride(track.id, next)
      }
      onClose()
    } catch (err) {
      console.warn('[admin] could not save track', err)
      setError(`${t('admin.saveFailed')} ${formatOverrideError(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const onReset = async () => {
    if (canPublish) {
      setSaving(true)
      try {
        await publishTrackOverride(track.id, null)
        setGlobalTrackOverride(track.id, null)
        onClose()
      } catch (err) {
        console.warn('[admin] could not reset track', err)
        setError(`${t('admin.saveFailed')} ${formatOverrideError(err)}`)
      } finally {
        setSaving(false)
      }
    } else {
      replaceOverride(track.id, null)
      onClose()
    }
  }

  const inputClasses =
    'w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'

  // Preview reflects the pending edit: a new file, or the current / entered cover.
  const previewTrack: Track = { ...track, artwork: preview || fields.cover.trim() || track.artwork }

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('admin.editTrack')}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden p-3 sm:p-4"
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div className="backdrop-glass relative z-10 flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-raised shadow-2xl sm:max-h-[85dvh]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="min-w-0 truncate text-sm font-semibold text-fg">{t('admin.editTrack')}</h2>
          <IconButton label={t('action.close')} size="sm" onClick={onClose}>
            <CloseIcon size={18} />
          </IconButton>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void onSave()
          }}
          className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-4"
          noValidate
        >
          <div className="flex items-center gap-4">
            <Artwork track={previewTrack} className="h-20 w-20 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-fg">{fields.title.trim() || track.title}</p>
              <p className="truncate font-mono text-[11px] text-dim">{fields.artist.trim() || track.artist}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block mb-2 text-xs font-medium text-dim">{t('admin.trackTitle')}</label>
              <input
                value={fields.title}
                onChange={(event) => setFields((current) => ({ ...current, title: event.target.value }))}
                placeholder={track.title}
                className={inputClasses}
              />
            </div>
            <div>
              <label className="block mb-2 text-xs font-medium text-dim">{t('admin.trackArtist')}</label>
              <input
                value={fields.artist}
                onChange={(event) => setFields((current) => ({ ...current, artist: event.target.value }))}
                placeholder={track.artist}
                className={inputClasses}
              />
            </div>
          </div>

          <div>
            <label className="block mb-2 text-xs font-medium text-dim">{t('admin.coverUrl')}</label>
            <div className="space-y-2">
              <input
                value={fields.cover}
                onChange={(event) =>
                  setFields((current) => ({ ...current, cover: event.target.value }))
                }
                placeholder={t('admin.coverUrlPlaceholder')}
                aria-label={t('admin.coverUrl')}
                className={inputClasses}
              />
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-accent/90 transition-colors hover:bg-fg/[0.05] hover:text-accent">
                <input type="file" accept="image/*" hidden onChange={onImageFile} />
                {processing ? t('admin.uploading') : t('admin.chooseCover')}
              </label>
            </div>
            {error && <p className="mt-2 text-xs text-accent">{error}</p>}
          </div>

          <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center justify-between gap-3 sm:justify-start sm:gap-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md px-2 py-2 text-sm text-dim transition-colors hover:text-fg"
              >
                {t('admin.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void onReset()}
                disabled={saving}
                className="rounded-md px-2 py-2 text-sm font-medium text-accent/90 transition-colors hover:text-accent disabled:opacity-40"
              >
                {t('admin.reset')}
              </button>
            </div>
            <button
              type="submit"
              disabled={saving || processing}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-60 sm:w-auto"
            >
              {saving ? t('admin.uploading') : t('admin.save')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
