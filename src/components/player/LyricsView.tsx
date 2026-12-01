import { useEffect, useRef, useState } from 'react'
import { useT } from '@/lib/i18n'
import { fetchLyrics, readCachedLyrics, writeCachedLyrics } from '@/services/lyrics'
import type { LyricLine, Lyrics } from '@/services/lyrics'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import type { Track } from '@/data/types'

type Status = 'loading' | 'ready' | 'empty' | 'error'

interface State {
  lyrics: Lyrics | null
  status: Status
}

/** How long the auto-scroll stays paused after the user scrolls the lyrics by hand. */
const RESUME_MS = 4000

/**
 * Apple-Music-style fade: the first and last visible lines dissolve into the panel edge instead of
 * being clipped. The `-webkit-` twin keeps Safari in line with the standard property.
 */
const FADE_MASK =
  '[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_14%,black_86%,transparent)] [mask-image:linear-gradient(to_bottom,transparent,black_14%,black_86%,transparent)]'

/**
 * Half a panel of breathing room above and below the list, so the very first and very last line can
 * still reach the middle of the panel when they are active. The mobile panel is a square, so `50%`
 * of its width is exactly half its height; the desktop panel is capped at 70vh, so 35vh is half.
 */
const CENTERING_PAD = 'py-[50%] md:py-[35vh]'

/** Index of the last line whose timestamp has been reached (-1 before the first line). */
function activeLineIndex(lines: LyricLine[], time: number): number {
  let lo = 0
  let hi = lines.length - 1
  let idx = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= time + 0.05) {
      idx = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return idx
}

/**
 * Synced-lyrics panel. Fetches once per track from LRCLIB (cached in localStorage), follows the
 * playing position, keeps the active line centred, and seeks on tap. Mount it with
 * `key={track.id}` so cached lyrics are applied synchronously on the first render.
 */
export function LyricsView({ track }: { track: Track }) {
  const t = useT()
  const seek = usePlayer((s) => s.seek)

  const [state, setState] = useState<State>(() => {
    const cached = readCachedLyrics(track.id)
    return cached ? { lyrics: cached, status: 'ready' } : { lyrics: null, status: 'loading' }
  })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    // The cache already resolved this track — nothing to fetch.
    if (readCachedLyrics(track.id)) return
    let cancelled = false
    void fetchLyrics({
      trackName: track.title,
      artistName: track.artist,
      duration: track.duration ?? 0,
    })
      .then((result) => {
        if (cancelled) return
        if (!result) {
          setState((s) => ({ ...s, status: 'empty' }))
          return
        }
        writeCachedLyrics(track.id, result)
        setState({ lyrics: result, status: 'ready' })
      })
      .catch(() => {
        if (!cancelled) setState((s) => ({ ...s, status: 'error' }))
      })
    return () => {
      cancelled = true
    }
  }, [track.id, track.title, track.artist, track.duration, reloadKey])

  const { lyrics, status } = state
  const lines: LyricLine[] | null = lyrics && lyrics.synced.length > 0 ? lyrics.synced : null

  // Re-render only at line boundaries, not on every 4 Hz progress tick.
  const activeIndex = useProgress((s) => (lines ? activeLineIndex(lines, s.currentTime) : -1))

  const containerRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeRef = useRef(-1)
  const autoScroll = useRef(true)
  const resumeTimer = useRef<number>(0)

  // Scroll the container itself (never the sheet behind it) so the active line sits mid-panel.
  const center = (index: number) => {
    const el = containerRef.current
    const line = lineRefs.current[index]
    if (!el || !line) return
    el.scrollTo({ top: line.offsetTop - el.clientHeight / 2 + line.clientHeight / 2, behavior: 'smooth' })
  }

  // A manual scroll pauses auto-scroll, then it quietly snaps back to the active line.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const pause = () => {
      autoScroll.current = false
      window.clearTimeout(resumeTimer.current)
      resumeTimer.current = window.setTimeout(() => {
        autoScroll.current = true
        center(activeRef.current)
      }, RESUME_MS)
    }
    el.addEventListener('wheel', pause, { passive: true })
    el.addEventListener('touchmove', pause, { passive: true })
    el.addEventListener('pointerdown', pause)
    return () => {
      el.removeEventListener('wheel', pause)
      el.removeEventListener('touchmove', pause)
      el.removeEventListener('pointerdown', pause)
      window.clearTimeout(resumeTimer.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    activeRef.current = activeIndex
    if (activeIndex >= 0 && autoScroll.current) center(activeIndex)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex])

  if (status === 'loading') {
    return (
      <div className="grid h-full w-full place-items-center">
        <p className="animate-pulse text-sm text-dim">{t('lyrics.loading')}</p>
      </div>
    )
  }

  if (status !== 'ready' || !lyrics) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm text-dim">{t('lyrics.none')}</p>
        {status === 'error' && (
          <button
            type="button"
            onClick={() => {
              setState((s) => ({ ...s, status: 'loading' }))
              setReloadKey((k) => k + 1)
            }}
            className="rounded-full border border-line px-4 py-1.5 text-xs text-fg transition-colors duration-100 hover:bg-raised"
          >
            {t('lyrics.retry')}
          </button>
        )}
      </div>
    )
  }

  if (lines) {
    return (
      // `relative` makes this the offset parent, so `offsetTop` below is measured from the panel
      // itself rather than from some ancestor further up the sheet.
      <div
        ref={containerRef}
        className={`relative h-full min-h-0 w-full overflow-y-auto overscroll-contain ${FADE_MASK}`}
      >
        <div className={`flex flex-col gap-4 px-3 ${CENTERING_PAD}`}>
          {lines.map((line, i) => {
            const active = i === activeIndex
            return (
              <button
                key={`${line.time}-${i}`}
                ref={(el) => {
                  lineRefs.current[i] = el
                }}
                type="button"
                onClick={() => seek(line.time)}
                className={`block w-full origin-left text-left text-lg font-medium leading-snug transition-all duration-300 motion-reduce:transition-none ${
                  active ? 'scale-105 font-bold text-accent' : 'text-fg opacity-40 hover:opacity-70'
                }`}
              >
                {line.text || '\u00A0'}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  // Plain (untimed) lyrics: a clean, non-interactive scroll.
  return (
    <div className="relative h-full min-h-0 w-full overflow-y-auto overscroll-contain">
      <div className="flex flex-col gap-4 px-3 py-6">
        {lyrics.plain.map((line, i) => (
          <p key={i} className="text-lg font-medium leading-snug text-fg opacity-80">
            {line}
          </p>
        ))}
      </div>
    </div>
  )
}
