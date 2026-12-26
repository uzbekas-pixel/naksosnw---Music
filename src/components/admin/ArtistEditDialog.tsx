import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon, NoteIcon } from '@/components/icons'
import { useArtistImage } from '@/hooks/useArtistImage'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { IconButton } from '@/components/ui/IconButton'
import { useAdminAccess } from '@/lib/adminAccess'
import { artistKey } from '@/lib/artists'
import { compressImage } from '@/lib/image'
import { useT } from '@/lib/i18n'
import { deleteArtistOverride, pushArtistOverride, uploadArtistImage } from '@/services/artistOverrides'
import { recordMonitorEvent } from '@/services/monitoring'
import { formatOverrideError } from '@/services/globalOverrides'
import { useArtistOverrides, type ArtistOverride } from '@/store/artistOverrides'

/**
 * Edit an artist's photo and display name. Writes go into the shared artist override store
 * (`artist_overrides` + public image storage), so the custom image is shown everywhere and to
 * every user. Verified admins publish to every user; only a no-cloud local host can save a
 * device-local edit.
 *
 * Only reachable from the Admin Panel (`/admin`).
 */
export function ArtistEditDialog({
  open,
  onClose,
  artistName,
}: {
  open: boolean
  onClose: () => void
  artistName: string
}) {
  const t = useT()
  const { canPublish } = useAdminAccess()
  const key = artistKey(artistName)
  // Select the layer this dialog writes (or `undefined`), never allocating a fresh object here.
  const stored = useArtistOverrides((s) => (canPublish ? s.cloud : s.local)[key])

  const [fields, setFields] = useState({
    displayName: stored?.displayName ?? '',
    imageUrl: stored?.imageUrl ?? '',
  })
  // A freshly picked file is held as a blob until Save uploads it to shared storage — it is never
  // written to localStorage as a data URL.
  const [pendingImage, setPendingImage] = useState<Blob | null>(null)
  const [preview, setPreview] = useState(stored?.imageUrl ?? '')
  const [processing, setProcessing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [failedPreview, setFailedPreview] = useState<string | null>(null)
  const [failedResolved, setFailedResolved] = useState<string | null>(null)
  // Resolved automatic / catalog portrait (Deezer or track cover), shown when no custom photo is
  // saved or picked. It is display-only: nothing here is written into override storage on save.
  const { src: resolvedSrc, source: resolvedSource, onError: onResolvedError } = useArtistImage(artistName)
  const showResolved = Boolean(resolvedSrc) && resolvedSource !== 'manual' && failedResolved !== resolvedSrc
  // Object URL backing a local (unsaved) preview, revoked when it is replaced or the dialog closes.
  const objectUrlRef = useRef<string | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, dialogRef)

  // Escape closes the sheet, matching the backdrop tap.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Release the preview object URL once the dialog goes away.
  useEffect(() => () => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
  }, [])

  const clearPreview = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setPendingImage(null)
    setFields((current) => ({ ...current, imageUrl: '' }))
    setPreview('')
  }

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
        message: `artist photo: ${err instanceof Error ? err.message : String(err)}`,
        artist: artistName,
      })
      setError(t('import.imageFailed'))
    } finally {
      setProcessing(false)
    }
  }

  const onSave = async () => {
    const override: ArtistOverride = {}
    if (fields.displayName.trim()) override.displayName = fields.displayName.trim()
    setSaving(true)
    try {
      // A picked file is uploaded to shared storage first; the override then holds a durable public
      // URL instead of a device-local data URL. A failed upload stops the save so the UI never
      // reports success while the old image stays in place.
      if (pendingImage) {
        override.imageUrl = await uploadArtistImage(key, pendingImage)
      } else if (fields.imageUrl.trim()) {
        override.imageUrl = fields.imageUrl.trim()
      }
      const next: ArtistOverride = { ...override, updatedAt: Date.now() }
      if (canPublish) {
        await pushArtistOverride(key, next)
        useArtistOverrides.getState().setCloudOverride(key, next)
      } else {
        useArtistOverrides.getState().setLocalOverride(key, next)
      }
      onClose()
    } catch (err) {
      console.warn('[admin] could not save artist', err)
      setError(`${t('admin.saveFailed')} ${formatOverrideError(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const onReset = async () => {
    if (canPublish) {
      setSaving(true)
      try {
        await deleteArtistOverride(key)
        useArtistOverrides.getState().setCloudOverride(key, null)
        onClose()
      } catch (err) {
        console.warn('[admin] could not reset artist', err)
        setError(`${t('admin.saveFailed')} ${formatOverrideError(err)}`)
      } finally {
        setSaving(false)
      }
    } else {
      useArtistOverrides.getState().setLocalOverride(key, null)
      onClose()
    }
  }

  const inputClasses =
    'w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden p-3 sm:p-4 ${
        open ? '' : 'pointer-events-none'
      }`}
      inert={!open}
    >
      {/* Backdrop: fades in/out, closes on click. */}
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-200 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      {/* Centered dialog: scales + fades in, constrained width, scrollable body. */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('admin.editArtist')}
        className={`backdrop-glass pointer-events-auto relative z-10 flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-raised shadow-2xl transition-all duration-200 ease-out motion-reduce:transition-none sm:max-h-[85dvh] ${
          open ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-2 scale-95 opacity-0'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="min-w-0 truncate text-sm font-semibold text-fg">{t('admin.editArtist')}</h2>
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
          <div>
            <label className="block mb-2 text-xs font-medium text-dim">{t('admin.displayName')}</label>
            <input
              value={fields.displayName}
              onChange={(event) =>
                setFields((current) => ({ ...current, displayName: event.target.value }))
              }
              placeholder={t('admin.displayNamePlaceholder')}
              className={inputClasses}
            />
          </div>
          <div>
            <label className="block mb-2 text-xs font-medium text-dim">{t('admin.photoUrl')}</label>
            <div className="space-y-2">
              <input
                value={fields.imageUrl}
                onChange={(event) =>
                  setFields((current) => ({ ...current, imageUrl: event.target.value }))
                }
                placeholder={t('admin.photoUrlPlaceholder')}
                aria-label={t('admin.photoUrl')}
                className={inputClasses}
              />
              <label className="flex items-center gap-2 rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-accent/90 transition-colors hover:bg-fg/[0.05] hover:text-accent cursor-pointer">
                <input type="file" accept="image/*" hidden onChange={onImageFile} />
                {processing ? t('admin.uploading') : t('admin.chooseFile')}
              </label>
            </div>
            {error && <p className="mt-2 text-xs text-accent">{error}</p>}
            {preview && failedPreview !== preview ? (
              <div className="mt-3 flex flex-wrap items-start gap-3">
                <div className="relative">
                  <img
                    src={preview}
                    alt=""
                    draggable={false}
                    onError={() => setFailedPreview(preview)}
                    className="h-32 w-32 rounded-xl object-cover object-[center_20%] border border-line"
                  />
                  <button
                    type="button"
                    aria-label={t('action.clear')}
                    onClick={clearPreview}
                    className="absolute -top-3 -right-3 flex h-6 w-6 items-center justify-center rounded-full border border-line bg-raised text-xs text-dim hover:text-accent transition-colors"
                  >
                    ✕
                  </button>
                </div>
                <span className="inline-flex items-center rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">
                  {t('admin.badge.customPhoto')}
                </span>
              </div>
            ) : showResolved ? (
              <div className="mt-3 flex flex-wrap items-start gap-3">
                <img
                  src={resolvedSrc}
                  alt=""
                  draggable={false}
                  onError={() => {
                    setFailedResolved(resolvedSrc ?? null)
                    onResolvedError()
                  }}
                  className="h-32 w-32 rounded-xl object-cover object-[center_20%] border border-line"
                />
                <span className="hairline inline-flex items-center rounded-full bg-raised/40 px-2 py-0.5 text-[10px] font-medium text-dim">
                  {t('admin.badge.autoPhoto')}
                </span>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-start gap-3">
                <span className="grid h-32 w-32 place-items-center rounded-xl border border-line bg-base/50 text-dim">
                  <NoteIcon size={28} />
                </span>
                <span className="inline-flex items-center rounded-full bg-raised-2 px-2 py-0.5 text-[10px] font-medium text-dim">
                  {t('admin.badge.noPhoto')}
                </span>
              </div>
            )}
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
