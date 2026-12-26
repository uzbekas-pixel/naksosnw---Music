import { useEffect, useRef, useState } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { CheckIcon, LinkIcon, QuoteIcon, ShareIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { LyricsShareSheet } from '@/components/share/LyricsShareSheet'
import { useT } from '@/lib/i18n'
import { buildTrackShareUrl } from '@/lib/trackLink'
import type { Track } from '@/data/types'

/**
 * Gradient + glow behind the share card, derived from the live accent token so the card follows
 * whatever accent the user picked in Settings.
 */
const CARD_BG =
  'radial-gradient(130% 120% at 15% 5%, color-mix(in srgb, var(--color-accent) 55%, #fff) 0%, transparent 45%), linear-gradient(150deg, color-mix(in srgb, var(--color-accent) 60%, #000) 0%, color-mix(in srgb, var(--color-accent) 85%, #000) 48%, var(--color-accent) 100%)'

/** Decorative equalizer bars in the card header. */
const BRAND_BARS = [0.5, 1, 0.7, 0.9]

/**
 * Social share card for a track: a branded, accent-tinted preview card with the cover, title and
 * artist, plus the device's native share sheet and a copy-link fallback. Opened from the ⋯ menu.
 */
export function ShareSheet({ track, onClose }: { track: Track; onClose: () => void }) {
  const t = useT()
  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(true, panelRef)
  const [copied, setCopied] = useState(false)
  const [card, setCard] = useState(false)
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const shareText = t('share.text', { title: track.title, artist: track.artist })
  const url = buildTrackShareUrl(track)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // While the lyrics card builder is on top, Escape belongs to it.
      if (e.key === 'Escape' && !card) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, card])

  // Drop the "copied" confirmation back to idle after a beat.
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(id)
  }, [copied])

  const copyLink = async () => {
    const payload = url ? `${shareText}\n${url}` : shareText
    try {
      await navigator.clipboard.writeText(payload)
      setCopied(true)
    } catch {
      // Clipboard access can be blocked (permissions / insecure context); fail quietly.
    }
  }

  const nativeShare = async () => {
    try {
      await navigator.share({ title: track.title, text: shareText, url: url || undefined })
    } catch {
      // The user dismissed the sheet, or sharing was blocked — nothing to recover.
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('share.title')}
      className="fixed inset-0 z-[70] flex items-end justify-center md:items-center"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('action.close')}
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <div
        ref={panelRef}
        className="relative max-h-[92dvh] w-full max-w-sm animate-sheet overflow-y-auto rounded-t-md border border-line bg-raised p-5 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] text-fg motion-reduce:animate-none md:rounded-md md:pb-5 md:shadow-float"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('share.title')}</h2>
          <button
            type="button"
            aria-label={t('action.close')}
            onClick={onClose}
            className="grid h-8 w-8 place-items-center text-dim transition-colors hover:text-fg"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {/* The share card itself. */}
        <div className="relative mt-4 overflow-hidden rounded-md p-5" style={{ backgroundImage: CARD_BG }}>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/25 blur-3xl" />
            <div className="absolute -bottom-12 -left-8 h-36 w-36 rounded-full bg-black/20 blur-3xl" />
          </div>

          <div className="relative flex items-center gap-2 text-white">
            <span aria-hidden="true" className="flex h-5 items-end gap-[3px]">
              {BRAND_BARS.map((h, i) => (
                <span key={i} className="w-1 rounded-full bg-white" style={{ height: `${h * 100}%` }} />
              ))}
            </span>
            <span className="font-mono text-xs font-semibold tracking-[0.14em]">naksosnw - Music</span>
          </div>

          <div className="relative mt-4 flex items-center gap-4">
            <Artwork track={track} className="h-20 w-20 shrink-0 shadow-2xl" />
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-white">{track.title}</p>
              <p className="truncate text-sm text-white/75">{track.artist}</p>
            </div>
          </div>

          <p className="relative mt-4 truncate font-mono text-[10px] uppercase tracking-[0.18em] text-white/60">
            {t('home.nowPlaying')}
          </p>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-dim">{t('share.subtitle')}</p>

        <div className="mt-4 flex flex-col gap-2">
          {canNativeShare && (
            <button
              type="button"
              onClick={() => void nativeShare()}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98]"
            >
              <ShareIcon size={17} />
              {t('share.share')}
            </button>
          )}
          <button
            type="button"
            onClick={() => void copyLink()}
            className="hairline flex h-11 w-full items-center justify-center gap-2 rounded-md text-sm font-medium text-fg transition-colors hover:bg-raised-2"
          >
            {copied ? <CheckIcon size={17} className="text-accent" /> : <LinkIcon size={17} />}
            {copied ? t('share.copied') : t('share.copyLink')}
          </button>
          <button
            type="button"
            onClick={() => setCard(true)}
            className="hairline flex h-11 w-full items-center justify-center gap-2 rounded-md text-sm font-medium text-fg transition-colors hover:bg-raised-2"
          >
            <QuoteIcon size={17} />
            {t('lyrics.card')}
          </button>
        </div>
      </div>

      {card && <LyricsShareSheet track={track} onClose={() => setCard(false)} />}
    </div>,
    document.body,
  )
}
