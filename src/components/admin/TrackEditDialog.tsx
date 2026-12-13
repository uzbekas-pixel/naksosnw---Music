import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { Artwork } from '@/components/player/Artwork'
import { compressImage } from '@/lib/image'
import { useT } from '@/lib/i18n'
import { uploadArtistImage } from '@/services/artistOverrides'
import { deleteTrackOverride, pushTrackOverride } from '@/services/trackOverrides'
import type { Track } from '@/data/types'
import { useAdmin, type TrackEdit } from '@/store/admin'

/**
 * Globally edit a track's title, artist and artwork, or hide / feature it. Writes are merged into
 * the shared track override store (`track_overrides` + the shared `artist-images` bucket), so they
 * apply everywhere the track is rendered and are visible to every user.
 *
 * Only reachable from the Admin Panel (`/admin`).
 */
export function TrackEditDialog({ track, onClose }: { track: Track; onClose: () => void }) {
  const t = useT()
  const setOverride = useAdmin((s) => s.setTrackOverride)
  const removeOverride = useAdmin((s) => s.removeTrackOverride)
  // Select the stored override directly (or `undefined`); never allocate `?? {}` here.
  const stored = useAdmin((s) => s.trackOverrides[track.id])

  const [fields, setFields] = useState({
    title: stored?.title ?? '',
    artist: stored?.artist ?? '',
    artwork: stored?.artwork ?? '',
  })
  const [hidden, setHidden] = useState(stored?.hidden ?? false)
  const [featured, setFeatured] = useState(stored?.featured ?? false)
  // A freshly picked file is held as a blob until Save uploads it to shared storage.
  const [pendingImage, setPendingImage] = useState<Blob | null>(null)
  const [preview, setPreview] = useState('')
  const [processing, setProcessing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const objectUrlRef = useRef<string | null>(null)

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
    event.target.value = ''
    const file = event.target.files?.[0]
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
    } catch {
      setError(t('import.imageFailed'))
    } finally {
      setProcessing(false)
    }
  }

  const onSave = async () => {
    const patch: Partial<TrackEdit> = { hidden, featured }
    if (fields.title.trim()) patch.title = fields.title.trim()
    if (fields.artist.trim()) patch.artist = fields.artist.trim()
    setSaving(true)
    try {
      // A picked file is uploaded to shared storage first; the override then holds a durable public
      // URL (with its `?v=` cache-buster) instead of a device-local data URL.
      if (pendingImage) {
        const uploaded = await uploadArtistImage(track.id, pendingImage)
        if (uploaded) patch.artwork = uploaded
      } else if (fields.artwork.trim()) {
        patch.artwork = fields.artwork.trim()
      }
      setOverride(track.id, patch)
      await pushTrackOverride(track.id, useAdmin.getState().trackOverrides[track.id])
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const onReset = () => {
    removeOverride(track.id)
    void deleteTrackOverride(track.id)
    onClose()
  }

  const inputClasses =
    'w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'

  // Preview reflects the pending edit: a new file, or the current / entered artwork.
  const previewTrack: Track = { ...track, artwork: preview || fields.artwork.trim() || track.artwork }

  return createPortal(
    <div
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
                value={fields.artwork}
                onChange={(event) =>
                  setFields((current) => ({ ...current, artwork: event.target.value }))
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

          <div className="space-y-3">
            <label className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm text-fg">{t('admin.hidden')}</span>
                <span className="block text-xs text-dim">{t('admin.hiddenHint')}</span>
              </span>
              <input
                type="checkbox"
                checked={hidden}
                onChange={(event) => setHidden(event.target.checked)}
                className="h-5 w-9 shrink-0 accent-[var(--color-accent)]"
              />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm text-fg">{t('admin.featured')}</span>
                <span className="block text-xs text-dim">{t('admin.featuredHint')}</span>
              </span>
              <input
                type="checkbox"
                checked={featured}
                onChange={(event) => setFeatured(event.target.checked)}
                className="h-5 w-9 shrink-0 accent-[var(--color-accent)]"
              />
            </label>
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
                onClick={onReset}
                className="rounded-md px-2 py-2 text-sm font-medium text-accent/90 transition-colors hover:text-accent"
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
