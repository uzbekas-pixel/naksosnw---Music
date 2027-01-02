import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon, NoteIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { useT } from '@/lib/i18n'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { NOTE_MAX_LENGTH, deleteTrackNote, getTrackNote, saveTrackNote } from '@/services/trackNotes'
import type { Track } from '@/data/types'

/**
 * Compact modal/sheet for the personal track note ("capsule"). Writes and deletes persist keyed by
 * canonical track id with an artist + title fallback, so playlist refreshes never lose a note.
 */
export function TrackNoteSheet({
  track,
  onClose,
  onSaved,
}: {
  track: Track
  onClose: () => void
  onSaved?: (text: string) => void
}) {
  const t = useT()
  const existing = getTrackNote(track)
  const [text, setText] = useState(existing?.text ?? '')
  const [tag, setTag] = useState(existing?.tag ?? '')
  const [saved, setSaved] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(true, dialogRef, { initialFocusRef: textRef })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const trimmed = text.trim()
  const canSave = trimmed.length > 0 && trimmed.length <= NOTE_MAX_LENGTH

  const save = () => {
    if (!canSave) return
    saveTrackNote(track, trimmed, tag.trim() || undefined)
    setSaved(true)
    onSaved?.(trimmed)
    window.setTimeout(onClose, 250)
  }

  return createPortal(
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[95] overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={t('note.title')}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('action.close')}
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <div className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-md p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:inset-0 sm:flex sm:items-center sm:justify-center sm:p-4">
        <div className="relative w-full overflow-hidden rounded-2xl border border-line bg-raised shadow-2xl">
          <div className="flex items-center gap-2 border-b border-line px-4 py-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
              <NoteIcon size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-fg">{t('note.title')}</p>
              <p className="truncate text-xs text-dim">
                {track.title} — {track.artist}
              </p>
            </div>
            <IconButton label={t('action.close')} size="sm" onClick={onClose}>
              <CloseIcon size={18} />
            </IconButton>
          </div>
          <div className="space-y-3 p-4">
            <textarea
              ref={textRef}
              value={text}
              maxLength={NOTE_MAX_LENGTH}
              rows={3}
              onChange={(event) => {
                setText(event.target.value)
                setSaved(false)
              }}
              placeholder={t('note.placeholder')}
              className="w-full resize-none rounded-xl border border-line bg-base/50 px-3 py-2.5 text-sm text-fg placeholder:text-dim focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={tag}
                maxLength={40}
                onChange={(event) => setTag(event.target.value)}
                placeholder={t('note.tagPlaceholder')}
                className="min-w-0 flex-1 rounded-xl border border-line bg-base/50 px-3 py-2 text-xs text-fg placeholder:text-dim focus:border-accent/60 focus:outline-none"
              />
              <span className="tnum shrink-0 font-mono text-[11px] text-dim">
                {trimmed.length}/{NOTE_MAX_LENGTH}
              </span>
            </div>
            {saved && (
              <p role="status" className="animate-fade text-xs text-accent motion-reduce:animate-none">
                {t('note.saved')}
              </p>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={save}
                disabled={!canSave}
                className="min-w-0 flex-1 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {t('note.save')}
              </button>
              {existing && (
                <button
                  type="button"
                  onClick={() => {
                    deleteTrackNote(track)
                    onSaved?.('')
                    onClose()
                  }}
                  className="shrink-0 rounded-xl border border-line px-4 py-2.5 text-sm text-red-400 transition-colors hover:border-red-400/50 hover:bg-red-500/10"
                >
                  {t('note.delete')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
