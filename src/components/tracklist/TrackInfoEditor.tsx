import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { CameraIcon, ResetIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { useT } from '@/lib/i18n'
import type { Track } from '@/data/types'
import { useLocalTracks } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'

const FIELD = 'w-full rounded-sm border border-line bg-base px-3 py-2 text-sm text-fg placeholder:text-dim'
const LABEL = 'font-mono text-[11px] uppercase tracking-[0.18em] text-dim'

/**
 * Obsidian-dark editor for a track's cover and text metadata. Opened from the ⋯ menu and
 * (via the cover badge) from the now-playing screen.
 */
export function TrackInfoEditor({ track, onClose }: { track: Track; onClose: () => void }) {
  const t = useT()
  const [title, setTitle] = useState(track.title)
  const [artist, setArtist] = useState(track.artist)
  const [file, setFile] = useState<File | null>(null)
  const [cleared, setCleared] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<string | null>(null)

  // Preview URLs are created in the event that selects the file, not in an effect.
  const setPreview = (next: File | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = next ? URL.createObjectURL(next) : null
    setUrl(urlRef.current)
  }

  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const pick = (next: File | null) => {
    if (next && !next.type.startsWith('image/')) return
    setFile(next)
    setPreview(next)
    if (next) setCleared(false)
  }

  // Preview reflects the pending edit: a new file, or the current artwork.
  const previewTrack: Track = {
    ...track,
    title,
    artist,
    artwork: cleared ? undefined : (url ?? track.artwork),
    albumId: cleared ? undefined : track.albumId,
  }

  const save = async () => {
    setSaving(true)
    try {
      const coverBlob = cleared ? null : (file ?? undefined)
      if (track.online) {
        // Discovered tracks live in the online store (localStorage), so edit them there.
        await useOnlineTracks.getState().updateMetadata(track.id, {
          title: title.trim(),
          artist: artist.trim(),
          coverBlob,
        })
      } else {
        await useLocalTracks.getState().updateTrackMetadata(track.id, {
          title: title.trim(),
          artist: artist.trim(),
          coverBlob,
        })
      }
    } finally {
      setSaving(false)
      onClose()
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('editor.title')}
      className="fixed inset-0 z-[70] flex items-end justify-center md:items-center"
    >
      <button type="button" tabIndex={-1} aria-label={t('action.close')} onClick={onClose} className="absolute inset-0 bg-black/60" />
      <div className="backdrop-glass relative max-h-[92dvh] w-full max-w-md animate-sheet overflow-y-auto rounded-t-md border border-line bg-raised p-5 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] text-fg motion-reduce:animate-none md:rounded-md md:pb-5 md:shadow-float">
        <div className="flex items-center justify-between">
          <h2 className={LABEL}>{t('editor.heading')}</h2>
          <button
            type="button"
            aria-label={t('action.close')}
            onClick={onClose}
            className="grid h-8 w-8 place-items-center text-dim transition-colors hover:text-fg"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            pick(e.dataTransfer.files[0] ?? null)
          }}
          className={`relative mx-auto mt-3 aspect-square w-36 overflow-hidden rounded-sm border transition-colors ${
            dragging ? 'border-accent' : 'border-line'
          }`}
        >
          <Artwork track={previewTrack} className="h-full w-full" />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/50 p-3 text-center text-xs font-medium text-white opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100"
          >
            <CameraIcon size={20} />
            {t('editor.clickOrDrop')}
          </button>
        </div>

        <div className="mt-2 flex items-center justify-center gap-4 text-xs">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="text-accent transition-opacity hover:opacity-80"
          >
            {t('editor.chooseImage')}
          </button>
          <button
            type="button"
            onClick={() => {
              setFile(null)
              setCleared(true)
            }}
            className="flex items-center gap-1.5 text-dim transition-colors hover:text-fg"
          >
            <ResetIcon size={14} />
            {t('editor.resetCover')}
          </button>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0] ?? null
            e.target.value = ''
            pick(picked)
          }}
        />

        <div className="mt-4 flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className={LABEL}>{t('editor.titleLabel')}</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('editor.titlePlaceholder')}
              className={FIELD}
              autoFocus
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL}>{t('editor.artistLabel')}</span>
            <input
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              placeholder={t('editor.artistPlaceholder')}
              className={FIELD}
            />
          </label>
        </div>

        <div className="mt-4 mb-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-sm px-4 py-2 text-sm text-dim transition-colors hover:text-fg"
          >
            {t('action.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-sm bg-accent px-4 py-2 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saving ? t('action.saving') : t('action.save')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
