import { useEffect, useMemo, useRef, useState } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { CheckIcon, DownloadIcon, LinkIcon, QuoteIcon, ShareIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { buildTrackShareUrl } from '@/lib/trackLink'
import { fetchLyrics, readCachedLyrics, readSubmittedLyrics, writeCachedLyrics } from '@/services/lyrics'
import type { Lyrics } from '@/services/lyrics'
import { cleanTrackMetadata } from '@/services/trackMetadata'
import { hasTrackOverride } from '@/services/trackOverrides'
import { isGeneratedCover, resolveArtwork } from '@/services/defaultCovers'
import { artistKey, parseArtists, withImageVersion } from '@/lib/artists'
import { useArtistOverrides } from '@/store/artistOverrides'
import { useLibrary } from '@/store/library'
import { useSettings } from '@/store/settings'
import type { Track } from '@/data/types'
import {
  CARD_THEMES,
  canvasToDataUrl,
  canvasToPngBlob,
  cardFileName,
  downloadBlob,
  loadArtwork,
  renderLyricCard,
  shareCardFile,
  type CardThemeId,
} from './lyricsCard'

/** How many lyric lines a card can hold. */
const MAX_LINES = 4
const MIN_LINES = 1

/** Flatten a lyrics payload to the display lines a card can quote (timed lines win, else plain). */
function extractLines(lyrics: Lyrics): string[] {
  const source = lyrics.synced.length > 0 ? lyrics.synced.map((line) => line.text) : lyrics.plain
  return source.map((line) => line.trim()).filter(Boolean)
}

/** Quoteable lines straight from the cache / a shared submission, or null when none are known yet. */
function readCachedLines(track: Track): string[] | null {
  const existing = readCachedLyrics(track.id) ?? readSubmittedLyrics(track.title, track.artist)?.lyrics ?? null
  return existing ? extractLines(existing) : null
}

/**
 * Lyrics share card builder. Lets the user pick 1–4 lyric lines, switch the card theme, preview the
 * rendered card and export it as a high-res PNG — shared as a file through the native sheet, or
 * downloaded. The plain link share from `ShareSheet` stays available here too.
 *
 * `lines` (and `activeIndex`) may be passed in by a caller that already has the lyrics (LyricsView);
 * otherwise the sheet resolves them itself from the cache / a shared submission / LRCLIB.
 */
export function LyricsShareSheet({
  track,
  lines: providedLines,
  activeIndex = -1,
  onClose,
}: {
  track: Track
  lines?: string[]
  activeIndex?: number
  onClose: () => void
}) {
  const t = useT()
  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(true, panelRef)
  const accent = useSettings((s) => s.accent)
  const album = useLibrary((s) => (track.albumId ? s.albumsById[track.albumId] : undefined))

  const { title, artist } = useMemo(
    () =>
      hasTrackOverride(track.id)
        ? { title: track.title, artist: track.artist }
        : cleanTrackMetadata(track.title, track.artist),
    [track.id, track.title, track.artist],
  )
  const cardTitle = title || track.title
  const cardArtist = artist || track.artist

  const [lines, setLines] = useState<string[] | null>(() =>
    providedLines ? providedLines.map((l) => l.trim()).filter(Boolean) : readCachedLines(track),
  )
  const [status, setStatus] = useState<'loading' | 'ready' | 'empty'>(() =>
    providedLines || lines !== null ? 'ready' : 'loading',
  )
  const [selected, setSelected] = useState<number[]>([])
  const [theme, setTheme] = useState<CardThemeId>('cover')
  // Tag the decoded image with the URL it came from: when the URL changes the derived `artworkImg`
  // is null at once, so a failed new load falls back to the monogram without a stale previous cover.
  const [decodedArtwork, setDecodedArtwork] = useState<{
    url: string | undefined
    img: HTMLImageElement | null
  }>({ url: undefined, img: null })
  const [busy, setBusy] = useState<'share' | 'download' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const preselected = useRef(false)

  const artistOverrides = useArtistOverrides((s) => s.artistOverrides)
  // Prefer the custom / shared artist photo, then the track's real cover art (or its album cover).
  // A built-in generated cover is not real artwork, so it falls through to the monogram fallback.
  const artworkUrl = useMemo(() => {
    for (const name of parseArtists(cardArtist)) {
      const override = artistOverrides[artistKey(name)]
      const photo = withImageVersion(override?.imageUrl, override?.updatedAt)
      if (photo) return photo
    }
    const cover = track.artwork ?? album?.artwork
    if (!cover || isGeneratedCover(cover)) return undefined
    return resolveArtwork(cover, accent)
  }, [artistOverrides, cardArtist, track.artwork, album?.artwork, accent])
  const artworkImg = decodedArtwork.url === artworkUrl ? decodedArtwork.img : null

  const shareText = t('card.shareText', { title: cardTitle, artist: cardArtist })
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  // Resolve the lyrics when the caller did not supply them and nothing is cached yet.
  useEffect(() => {
    if (providedLines || lines) return
    let cancelled = false
    void fetchLyrics({
      trackName: track.title,
      artistName: track.artist,
      duration: track.duration ?? 0,
      isShortPreview: track.isShortPreview,
    })
      .then((result) => {
        if (cancelled) return
        if (!result) {
          setStatus('empty')
          return
        }
        writeCachedLyrics(track.id, result)
        setLines(extractLines(result))
        setStatus('ready')
      })
      .catch(() => {
        if (!cancelled) setStatus('empty')
      })
    return () => {
      cancelled = true
    }
  }, [providedLines, lines, track.id, track.title, track.artist, track.duration, track.isShortPreview])

  // Pre-select the active line and its neighbours the first time the lines are known.
  useEffect(() => {
    if (!lines || preselected.current) return
    preselected.current = true
    const n = lines.length
    const start = Math.max(0, Math.min(activeIndex >= 0 ? activeIndex - 1 : 0, Math.max(0, n - MAX_LINES)))
    const window: number[] = []
    for (let i = start; i < n && window.length < MAX_LINES; i++) window.push(i)
    if (window.length === 0 && n > 0) window.push(0)
    setSelected(window)
  }, [lines, activeIndex])

  // Decode the cover once (same-origin / data / blob load directly; a remote cover uses
  // crossOrigin="anonymous", with a blob fallback inside loadArtwork, so the canvas stays clean).
  useEffect(() => {
    let cancelled = false
    void loadArtwork(artworkUrl).then((img) => {
      if (!cancelled) setDecodedArtwork({ url: artworkUrl, img })
    })
    return () => {
      cancelled = true
    }
  }, [artworkUrl])

  // The preview is derived, not stored: it re-renders whenever the selection, theme or artwork
  // changes, so no state has to be mutated from an effect.
  const previewUrl = useMemo(() => {
    if (!lines) return null
    const chosen = selected.map((i) => lines[i]).filter((l): l is string => Boolean(l))
    if (chosen.length === 0) return null
    const canvas = renderLyricCard({
      title: cardTitle,
      artist: cardArtist,
      lines: chosen,
      theme,
      accent,
      artwork: artworkImg,
      scale: 0.5,
    })
    // Guarded so a tainted canvas can never throw during render. If artwork somehow tainted the
    // canvas, redraw the preview without it so the monogram fallback still renders.
    const preview = canvasToDataUrl(canvas)
    if (preview || !artworkImg) return preview
    return canvasToDataUrl(
      renderLyricCard({
        title: cardTitle,
        artist: cardArtist,
        lines: chosen,
        theme,
        accent,
        artwork: null,
        scale: 0.5,
      }),
    )
  }, [lines, selected, theme, accent, artworkImg, cardTitle, cardArtist])

  // Toast / copied confirmations fade after a beat.
  useEffect(() => {
    if (!notice) return
    const id = window.setTimeout(() => setNotice(null), 2400)
    return () => window.clearTimeout(id)
  }, [notice])
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(id)
  }, [copied])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggleLine = (index: number) => {
    setSelected((prev) => {
      if (prev.includes(index)) {
        // Never drop below one line: the card needs something to quote.
        return prev.length <= MIN_LINES ? prev : prev.filter((i) => i !== index)
      }
      if (prev.length >= MAX_LINES) return prev
      return [...prev, index].sort((a, b) => a - b)
    })
  }

  const chosenLines = () => selected.map((i) => lines?.[i]).filter((l): l is string => Boolean(l))

  /** Render the export-sized card and resolve to a PNG blob. */
  const exportBlob = async (): Promise<Blob | null> => {
    const chosen = chosenLines()
    if (chosen.length === 0) return null
    const canvas = renderLyricCard({
      title: cardTitle,
      artist: cardArtist,
      lines: chosen,
      theme,
      accent,
      artwork: artworkImg,
      scale: 1,
    })
    const blob = await canvasToPngBlob(canvas)
    if (blob || !artworkImg) return blob
    // Safety net: never let a blocked/CORS artwork break export — redraw with the monogram tile.
    const fallback = renderLyricCard({
      title: cardTitle,
      artist: cardArtist,
      lines: chosen,
      theme,
      accent,
      artwork: null,
      scale: 1,
    })
    return canvasToPngBlob(fallback)
  }

  const download = async () => {
    if (busy) return
    setBusy('download')
    try {
      const blob = await exportBlob()
      if (!blob) {
        setNotice(t('card.hint'))
        return
      }
      downloadBlob(blob, cardFileName(cardTitle))
      setNotice(t('card.downloaded'))
    } finally {
      setBusy(null)
    }
  }

  const share = async () => {
    if (busy) return
    setBusy('share')
    try {
      const blob = await exportBlob()
      if (!blob) {
        setNotice(t('card.hint'))
        return
      }
      const filename = cardFileName(cardTitle)
      const result = await shareCardFile(blob, { title: cardTitle, text: shareText, filename })
      // No file sharing on this platform: fall back to a download so the action is never a dead end.
      if (result === 'unsupported') {
        downloadBlob(blob, filename)
        setNotice(t('card.downloaded'))
      }
    } finally {
      setBusy(null)
    }
  }

  const copyLink = async () => {
    const url = buildTrackShareUrl({ id: track.id, title: cardTitle, artist: cardArtist })
    const payload = url ? `${shareText}\n${url}` : shareText
    try {
      await navigator.clipboard.writeText(payload)
      setCopied(true)
    } catch {
      // Clipboard can be blocked (permissions / insecure context); fail quietly.
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('card.title')}
      className="fixed inset-0 z-[75] flex items-end justify-center md:items-center"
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
        className="relative max-h-[94dvh] w-full max-w-md animate-sheet overflow-y-auto rounded-t-md border border-line bg-raised p-5 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] text-fg motion-reduce:animate-none md:rounded-md md:pb-5 md:shadow-float"
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">
            <QuoteIcon size={14} />
            {t('card.title')}
          </h2>
          <button
            type="button"
            aria-label={t('action.close')}
            onClick={onClose}
            className="grid h-8 w-8 place-items-center text-dim transition-colors hover:text-fg"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {status === 'loading' && (
          <div className="grid h-64 place-items-center">
            <p className="animate-pulse text-sm text-dim">{t('lyrics.loading')}</p>
          </div>
        )}

        {status === 'empty' && (
          <div className="flex h-64 flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm text-dim">{t('card.noLyrics')}</p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-on-accent"
            >
              {t('action.close')}
            </button>
          </div>
        )}

        {status === 'ready' && lines && (
          <>
            {/* Card preview. */}
            <div className="mt-4">
              <div className="mx-auto w-full max-w-[260px] overflow-hidden rounded-md border border-line bg-base shadow-float">
                {previewUrl ? (
                  <img src={previewUrl} alt="" className="block w-full" style={{ aspectRatio: '4 / 5' }} />
                ) : (
                  <div className="grid bg-raised-2" style={{ aspectRatio: '4 / 5' }}>
                    <span className="self-center text-center text-xs text-dim">{t('card.rendering')}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Theme picker. */}
            <div className="mt-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('card.theme')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {CARD_THEMES.map((option) => {
                  const active = option.id === theme
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setTheme(option.id)}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                        active ? 'bg-accent text-on-accent' : 'hairline text-fg hover:bg-raised-2'
                      }`}
                    >
                      {t(option.label)}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Line selection. */}
            <div className="mt-5">
              <div className="flex items-baseline justify-between">
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('card.lines')}</p>
                <p className="text-[11px] text-dim">{t('card.selected', { n: selected.length })}</p>
              </div>
              <div className="mt-2 max-h-56 space-y-1 overflow-y-auto overscroll-contain pr-1">
                {lines.map((line, i) => {
                  const order = selected.indexOf(i)
                  const active = order >= 0
                  return (
                    <button
                      key={`${i}-${line}`}
                      type="button"
                      onClick={() => toggleLine(i)}
                      className={`flex w-full items-start gap-2.5 rounded-md px-3 py-2 text-left text-sm transition-colors ${
                        active ? 'bg-accent/12 text-fg' : 'text-dim hover:bg-raised-2 hover:text-fg'
                      }`}
                    >
                      <span
                        className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-semibold tnum ${
                          active ? 'bg-accent text-on-accent' : 'border border-line text-transparent'
                        }`}
                      >
                        {active ? order + 1 : '·'}
                      </span>
                      <span className="min-w-0 leading-snug">{line}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Actions. */}
            <div className="mt-5 flex flex-col gap-2">
              {canNativeShare && (
                <button
                  type="button"
                  onClick={() => void share()}
                  disabled={busy !== null}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
                >
                  <ShareIcon size={17} />
                  {busy === 'share' ? t('card.rendering') : t('card.share')}
                </button>
              )}
              <button
                type="button"
                onClick={() => void download()}
                disabled={busy !== null}
                className="hairline flex h-11 w-full items-center justify-center gap-2 rounded-md text-sm font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-60"
              >
                <DownloadIcon size={17} />
                {busy === 'download' ? t('card.rendering') : t('card.download')}
              </button>
              <button
                type="button"
                onClick={() => void copyLink()}
                className="hairline flex h-11 w-full items-center justify-center gap-2 rounded-md text-sm font-medium text-fg transition-colors hover:bg-raised-2"
              >
                {copied ? <CheckIcon size={17} className="text-accent" /> : <LinkIcon size={17} />}
                {copied ? t('share.copied') : t('share.copyLink')}
              </button>
            </div>

            {notice && <p className="mt-3 text-center text-xs text-accent">{notice}</p>}
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
