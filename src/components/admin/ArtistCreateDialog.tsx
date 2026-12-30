import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon, NoteIcon } from '@/components/icons'
import { PlusIcon, TrashIcon } from '@/components/icons-extra'
import { IconButton } from '@/components/ui/IconButton'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useAdminAccess } from '@/lib/adminAccess'
import { compressImage } from '@/lib/image'
import { useT } from '@/lib/i18n'
import { uploadArtistImage } from '@/services/artistOverrides'
import { uploadTrackAudio } from '@/services/adminUsers'
import {
  createAdminArtist,
  formatArtistCatalogError,
  newCatalogTrackId,
  type AdminArtistTrackInput,
} from '@/services/artistCatalog'
import { recordMonitorEvent } from '@/services/monitoring'
import { isNonArtistName } from '@/services/trackMetadata'

interface TrackDraft {
  key: string
  title: string
  src: string
  duration: string
  artwork: string
  audioFile: File | null
  coverFile: Blob | null
  coverPreview: string
}

function emptyTrack(): TrackDraft {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return {
    key: `draft-${uuid}`,
    title: '',
    src: '',
    duration: '',
    artwork: '',
    audioFile: null,
    coverFile: null,
    coverPreview: '',
  }
}

function parseDuration(raw: string): number | undefined {
  const text = raw.trim().replace(',', '.')
  if (!text) return undefined
  if (text.includes(':')) {
    const parts = text.split(':').map((part) => Number(part.trim()))
    if (parts.some((part) => !Number.isFinite(part) || part < 0)) return undefined
    const seconds = parts.reduce((total, part) => total * 60 + part, 0)
    return seconds > 0 ? Math.round(seconds) : undefined
  }
  const value = Number(text)
  return Number.isFinite(value) && value > 0 ? Math.round(value) : undefined
}

const INPUT =
  'w-full min-w-0 rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'

/**
 * Create a missing artist (name, photo, and one or more tracks) from the Admin Panel. Writes go
 * through `createAdminArtist`, which stores the shared artist override and the catalog tracks so
 * every user sees the new artist and their tracks. Admin-only; never renders for regular users.
 */
export function ArtistCreateDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated?: (name: string) => void
}) {
  const t = useT()
  const { allowed, canPublish } = useAdminAccess()
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, dialogRef)

  const [name, setName] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [pendingImage, setPendingImage] = useState<Blob | null>(null)
  const [imagePreview, setImagePreview] = useState('')
  const [tracks, setTracks] = useState<TrackDraft[]>(() => [emptyTrack()])
  const [processing, setProcessing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const objectUrlsRef = useRef<string[]>([])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, saving])

  useEffect(
    () => () => {
      for (const url of objectUrlsRef.current) URL.revokeObjectURL(url)
      objectUrlsRef.current = []
    },
    [],
  )

  if (!allowed) return null

  const trackObjectUrl = (blob: Blob): string => {
    const url = URL.createObjectURL(blob)
    objectUrlsRef.current.push(url)
    return url
  }

  const onArtistImageFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setProcessing(true)
    try {
      const blob = await compressImage(file)
      setPendingImage(blob)
      setImagePreview(trackObjectUrl(blob))
      setError('')
    } catch (err) {
      recordMonitorEvent({
        type: 'image_upload',
        message: `create artist photo: ${err instanceof Error ? err.message : String(err)}`,
        artist: name.trim(),
      })
      setError(t('import.imageFailed'))
    } finally {
      setProcessing(false)
    }
  }

  const updateTrack = (key: string, patch: Partial<TrackDraft>) => {
    setTracks((current) => current.map((track) => (track.key === key ? { ...track, ...patch } : track)))
  }

  const onAudioFile = (key: string, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null
    event.target.value = ''
    if (!file) return
    if (!canPublish) {
      setError(t('admin.create.uploadCloudOnly'))
      return
    }
    updateTrack(key, { audioFile: file, src: '' })
    setError('')
  }

  const onCoverFile = async (key: string, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!canPublish) {
      setError(t('admin.create.uploadCloudOnly'))
      return
    }
    setProcessing(true)
    try {
      const blob = await compressImage(file)
      const preview = trackObjectUrl(blob)
      setTracks((current) =>
        current.map((track) =>
          track.key === key ? { ...track, coverFile: blob, coverPreview: preview, artwork: '' } : track,
        ),
      )
      setError('')
    } catch (err) {
      recordMonitorEvent({
        type: 'image_upload',
        message: `create artist track cover: ${err instanceof Error ? err.message : String(err)}`,
        artist: name.trim(),
      })
      setError(t('import.imageFailed'))
    } finally {
      setProcessing(false)
    }
  }

  const removeTrack = (key: string) => {
    setTracks((current) => (current.length <= 1 ? current : current.filter((track) => track.key !== key)))
  }

  const onSave = async () => {
    if (!allowed) return
    const cleanName = name.replace(/\s+/g, ' ').trim()
    if (!cleanName) {
      setError(t('admin.create.nameRequired'))
      return
    }
    if (isNonArtistName(cleanName)) {
      setError(t('admin.create.nameInvalid'))
      return
    }
    const active = tracks.filter(
      (track) =>
        track.title.trim() ||
        track.src.trim() ||
        track.audioFile ||
        track.artwork.trim() ||
        track.coverFile,
    )
    if (active.length === 0) {
      setError(t('admin.create.tracksRequired'))
      return
    }
    for (const track of active) {
      if (!track.title.trim() || (!track.src.trim() && !track.audioFile)) {
        setError(t('admin.create.trackIncomplete'))
        return
      }
    }

    setSaving(true)
    setError('')
    try {
      let finalArtistImage = imageUrl.trim()
      if (pendingImage) {
        if (!canPublish) throw new Error(t('admin.create.uploadCloudOnly'))
        finalArtistImage = await uploadArtistImage(cleanName, pendingImage)
      }

      const prepared: AdminArtistTrackInput[] = []
      for (const draft of active) {
        const id = newCatalogTrackId()
        let src = draft.src.trim()
        if (draft.audioFile) {
          if (!canPublish) throw new Error(t('admin.create.uploadCloudOnly'))
          src = await uploadTrackAudio(draft.audioFile)
        }
        if (!/^(https?:\/\/|\/)/i.test(src)) {
          setError(t('admin.create.trackSourceInvalid'))
          setSaving(false)
          return
        }
        let artwork = draft.artwork.trim()
        if (draft.coverFile) {
          if (!canPublish) throw new Error(t('admin.create.uploadCloudOnly'))
          artwork = await uploadArtistImage(id, draft.coverFile)
        }
        prepared.push({
          id,
          title: draft.title.trim(),
          src,
          artwork: artwork || undefined,
          duration: parseDuration(draft.duration),
        })
      }

      await createAdminArtist({
        name: cleanName,
        imageUrl: finalArtistImage || undefined,
        tracks: prepared,
        publish: canPublish,
      })
      onCreated?.(cleanName)
      onClose()
    } catch (err) {
      console.warn('[admin] could not create artist', err)
      setError(`${t('admin.create.failed')} ${formatArtistCatalogError(err)}`)
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden p-3 sm:p-4 ${
        open ? '' : 'pointer-events-none'
      }`}
      inert={!open}
    >
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-200 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={() => {
          if (!saving) onClose()
        }}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('admin.create.title')}
        className={`backdrop-glass pointer-events-auto relative z-10 flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-raised shadow-2xl transition-all duration-200 ease-out motion-reduce:transition-none sm:max-h-[88dvh] ${
          open ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-2 scale-95 opacity-0'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="min-w-0 truncate text-sm font-semibold text-fg">{t('admin.create.title')}</h2>
          <IconButton label={t('action.close')} size="sm" onClick={onClose}>
            <CloseIcon size={18} />
          </IconButton>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void onSave()
          }}
          className="min-h-0 min-w-0 space-y-5 overflow-y-auto overscroll-contain p-4"
          noValidate
        >
          <p className="hairline rounded-xl bg-base/40 px-3 py-2.5 text-[11px] leading-relaxed text-dim">
            {t('admin.create.hint')}
          </p>

          <div className="min-w-0">
            <label className="mb-2 block text-xs font-medium text-dim">{t('admin.create.name')}</label>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('admin.create.namePlaceholder')}
              className={INPUT}
              autoComplete="off"
            />
          </div>

          <div className="min-w-0">
            <label className="mb-2 block text-xs font-medium text-dim">{t('admin.create.photoUrl')}</label>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-base/50 text-dim">
                  {imagePreview ? (
                    <img src={imagePreview} alt="" draggable={false} className="h-full w-full object-cover object-[center_20%]" />
                  ) : (
                    <NoteIcon size={18} />
                  )}
                </span>
                <input
                  value={imageUrl}
                  onChange={(event) => {
                    setImageUrl(event.target.value)
                    if (pendingImage) setPendingImage(null)
                  }}
                  placeholder={t('admin.photoUrlPlaceholder')}
                  className={INPUT}
                />
              </div>
              {canPublish && (
                <label className="flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-base/50 px-3.5 py-3 text-xs font-medium text-accent/90 transition-colors hover:bg-fg/[0.05] hover:text-accent">
                  <input type="file" accept="image/*" hidden onChange={(event) => void onArtistImageFile(event)} />
                  {processing ? t('admin.uploading') : t('admin.create.choosePhoto')}
                </label>
              )}
            </div>
          </div>

          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
                {t('admin.create.tracks')}
              </h3>
              <button
                type="button"
                onClick={() => setTracks((current) => [...current, emptyTrack()])}
                className="hairline inline-flex items-center gap-1.5 rounded-full bg-raised/40 px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:bg-raised-2"
              >
                <PlusIcon size={13} />
                {t('admin.create.addTrack')}
              </button>
            </div>

            {tracks.map((track, index) => (
              <div
                key={track.key}
                className="hairline min-w-0 space-y-3 rounded-xl border border-line bg-base/30 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-dim">
                    {t('admin.create.trackLabel', { n: index + 1 })}
                  </span>
                  {tracks.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeTrack(track.key)}
                      aria-label={t('admin.create.removeTrack')}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-red-400 transition-colors hover:bg-red-400/10"
                    >
                      <TrashIcon size={12} />
                      {t('admin.create.removeTrack')}
                    </button>
                  )}
                </div>

                <div className="min-w-0">
                  <label className="mb-1.5 block text-[11px] font-medium text-dim">
                    {t('admin.create.trackTitle')}
                  </label>
                  <input
                    value={track.title}
                    onChange={(event) => updateTrack(track.key, { title: event.target.value })}
                    placeholder={t('admin.create.trackTitlePlaceholder')}
                    className={INPUT}
                    autoComplete="off"
                  />
                </div>

                <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
                  <div className="min-w-0">
                    <label className="mb-1.5 block text-[11px] font-medium text-dim">
                      {t('admin.create.audioUrl')}
                    </label>
                    <input
                      value={track.src}
                      onChange={(event) => updateTrack(track.key, { src: event.target.value, audioFile: null })}
                      placeholder={t('admin.create.audioUrlPlaceholder')}
                      className={INPUT}
                      autoComplete="off"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1.5 block text-[11px] font-medium text-dim">
                      {t('admin.create.duration')}
                    </label>
                    <input
                      value={track.duration}
                      onChange={(event) => updateTrack(track.key, { duration: event.target.value })}
                      placeholder={t('admin.create.durationPlaceholder')}
                      inputMode="numeric"
                      className={INPUT}
                    />
                  </div>
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {canPublish ? (
                    <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-xl border border-line bg-base/50 px-3 py-2 text-xs text-accent/90 transition-colors hover:bg-fg/[0.05] hover:text-accent">
                      <input
                        type="file"
                        accept="audio/*"
                        hidden
                        onChange={(event) => onAudioFile(track.key, event)}
                      />
                      {t('admin.create.chooseAudio')}
                    </label>
                  ) : null}
                  {track.audioFile ? (
                    <span className="min-w-0 max-w-full truncate font-mono text-[11px] text-dim">
                      {track.audioFile.name}
                    </span>
                  ) : null}
                  {canPublish ? (
                    <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-xl border border-line bg-base/50 px-3 py-2 text-xs text-accent/90 transition-colors hover:bg-fg/[0.05] hover:text-accent">
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(event) => void onCoverFile(track.key, event)}
                      />
                      {t('admin.create.chooseCover')}
                    </label>
                  ) : null}
                  {track.coverPreview ? (
                    <img
                      src={track.coverPreview}
                      alt=""
                      draggable={false}
                      className="h-10 w-10 shrink-0 rounded-md border border-line object-cover"
                    />
                  ) : null}
                </div>

                <div className="min-w-0">
                  <label className="mb-1.5 block text-[11px] font-medium text-dim">
                    {t('admin.create.coverUrl')}
                  </label>
                  <input
                    value={track.artwork}
                    onChange={(event) =>
                      updateTrack(track.key, {
                        artwork: event.target.value,
                        coverFile: null,
                        coverPreview: '',
                      })
                    }
                    placeholder={t('admin.coverUrlPlaceholder')}
                    className={INPUT}
                    autoComplete="off"
                  />
                </div>
              </div>
            ))}
          </div>

          {error && (
            <p role="alert" className="break-words text-xs leading-relaxed text-accent">
              {error}
            </p>
          )}

          <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-md px-3 py-2 text-sm text-dim transition-colors hover:text-fg disabled:opacity-40"
            >
              {t('admin.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || processing}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-60 sm:w-auto"
            >
              {saving ? t('admin.saving') : t('admin.create.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
