import { useEffect, useRef, useState } from 'react'
import { CloseIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { buildLyricsFromText, hasTimeTags } from '@/services/lyrics'
import type { Lyrics } from '@/services/lyrics'

interface Props {
  /** Track length in seconds, used to auto-time raw lyrics. */
  duration: number
  /** Preserved so returning from the preview restores what the user typed. */
  initialText?: string
  onClose: () => void
  onPreview: (text: string, lyrics: Lyrics) => void
}

/**
 * Paste-only "Add lyrics" panel. The user drops in raw text (or pre-timed LRC) and taps Preview;
 * the timestamps are generated from the track duration and handed back for a live playback check.
 */
export function AddLyricsSheet({ duration, initialText = '', onClose, onPreview }: Props) {
  const t = useT()
  const [value, setValue] = useState(initialText)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    ref.current?.focus()
  }, [])

  // Close on Escape without letting the key reach the player sheet behind (which would close it).
  // Capture phase so this runs before the sheet's own window listener, then stop it cold.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const text = value.trim()
  const timed = hasTimeTags(text)

  const preview = () => {
    if (!text) return
    onPreview(value, buildLyricsFromText(value, duration))
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="glass animate-fade flex max-h-[86dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-md sm:rounded-md">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-fg">{t('lyrics.addTitle')}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('action.close')}
            className="grid h-8 w-8 place-items-center rounded-sm text-dim transition-colors hover:bg-raised hover:text-fg"
          >
            <CloseIcon size={18} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <p className="mb-2 text-xs leading-relaxed text-dim">{t('lyrics.addHint')}</p>
          <textarea
            ref={ref}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t('lyrics.addPlaceholder')}
            spellCheck={false}
            className="h-56 w-full resize-none rounded-sm border border-line bg-base p-3 font-mono text-[16px] leading-relaxed text-fg placeholder:text-dim focus:border-line-strong md:text-sm"
          />
          <p className="mt-2 text-[11px] text-dim">{timed ? t('lyrics.detectedLrc') : t('lyrics.detectedPlain')}</p>
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" onClick={onClose} className="h-9 px-3 text-sm text-dim transition-colors hover:text-fg">
            {t('action.cancel')}
          </button>
          <button
            type="button"
            onClick={preview}
            disabled={!text}
            className="h-9 rounded-sm bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-40"
          >
            {t('lyrics.preview')}
          </button>
        </footer>
      </div>
    </div>
  )
}
