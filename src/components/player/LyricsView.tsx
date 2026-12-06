import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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

/** Seconds before the first line at which the intro dots hand over to the 3-2-1 countdown. */
const COUNTDOWN_LEAD = 3

/**
 * Fraction of the panel height the active line sits at. Well below 0.5 so the karaoke block reads
 * as "upper middle": the intro dots and first lines start high up instead of dead centre, and there
 * is more room below for the upcoming lines before the bottom fade.
 */
const ACTIVE_RATIO = 0.3

/** Staggered delays that turn four identical dots into a left-to-right wave. */
const DOT_DELAYS = [
  '[animation-delay:0ms]',
  '[animation-delay:150ms]',
  '[animation-delay:300ms]',
  '[animation-delay:450ms]',
]

/**
 * Pulsing 4-dot wave: a staggered opacity + scale ripple. Shared by the instrumental intro and the
 * instrumental breaks between vocal lines, so a musical pause never leaves a dead screen. The dots
 * inherit `currentColor`, so the caller tints them with a `text-*` utility.
 */
function DotsWave({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ''}`}>
      {DOT_DELAYS.map((delay) => (
        <span
          key={delay}
          className={`h-2.5 w-2.5 rounded-full bg-current animate-dot motion-reduce:animate-none ${delay}`}
        />
      ))}
    </span>
  )
}

/**
 * Intro indicator: the pulsing dots while the intro is long, then a 3-2-1 countdown in the last
 * seconds. It is a normal block in the lyrics flow, laid out above the first line rather than
 * floating over the scrollport, so it can never overlap a lyric line at any scroll position or
 * screen size. The caller unmounts it as soon as the first line becomes active.
 */
function IntroIndicator({ stage }: { stage: number }) {
  return (
    <div className="pointer-events-none mb-4 flex h-16 w-full items-center justify-center">
      {stage > 0 ? (
        <span key={stage} className="tnum animate-fade text-5xl font-semibold text-fg md:text-6xl">
          {stage}
        </span>
      ) : (
        <DotsWave className="text-fg" />
      )}
    </div>
  )
}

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

  // Intro stage, derived so it only re-renders when the value flips: 0 = dots (still >3s out),
  // 3/2/1 = countdown, -1 = first line reached (overlay hidden).
  const firstTime = lines?.[0]?.time
  const introStage = useProgress((s) => {
    if (firstTime === undefined) return -1
    const left = firstTime - s.currentTime
    if (left <= 0) return -1
    return left <= COUNTDOWN_LEAD ? Math.ceil(left) : 0
  })

  const containerRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeRef = useRef(-1)
  const autoScroll = useRef(true)
  const resumeTimer = useRef<number>(0)

  // Measured height of the scroller. It scales the top/bottom pad below (see `ACTIVE_RATIO`), so the
  // first and last lines can still reach their resting position and the karaoke block never drifts
  // or clips at the panel edges. Measured in a layout effect (before paint) and kept in sync on resize.
  const [panelHeight, setPanelHeight] = useState(0)
  useLayoutEffect(() => {
    const el = containerRef.current
    // The scroller only exists once synced lines are rendered, so measure after that point.
    if (!el || !lines) return
    const measure = () => setPanelHeight(el.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [lines])

  // Scroll the container itself (never the sheet behind it) so the active line rests at `ACTIVE_RATIO`.
  const center = (index: number) => {
    const el = containerRef.current
    const line = lineRefs.current[index]
    if (!el || !line) return
    el.scrollTo({ top: line.offsetTop + line.clientHeight / 2 - el.clientHeight * ACTIVE_RATIO, behavior: 'smooth' })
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
    // Re-centre when the active line changes and also once the panel's height is measured/resized.
    if (activeIndex >= 0 && autoScroll.current) center(activeIndex)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, panelHeight])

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
      <div className="relative h-full min-h-0 w-full">
        <div
          ref={containerRef}
          className={`relative h-full min-h-0 w-full overflow-y-auto overscroll-contain ${FADE_MASK}`}
        >
          <div
            className="flex flex-col gap-4 px-3 text-center"
            // Pad the flow so the first/last lines can reach their resting position at `ACTIVE_RATIO`
            // (higher than centre, leaving more room for upcoming lines below). The intro indicator is
            // the first child, in the flow above line 1, so the dots/countdown own their own slot and
            // never overlap the lyrics.
            style={{ paddingTop: panelHeight * ACTIVE_RATIO, paddingBottom: panelHeight * (1 - ACTIVE_RATIO) }}
          >
            {introStage >= 0 && <IntroIndicator stage={introStage} />}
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
                  className={`block w-full leading-snug transition-all duration-300 motion-reduce:transition-none ${
                    active
                      ? 'lyric-glow scale-105 text-xl font-bold text-accent sm:text-2xl lg:text-3xl'
                      : 'text-base font-medium text-dim opacity-70 hover:opacity-100 sm:text-lg lg:text-xl'
                  }`}
                >
                  {line.text ? (
                    line.text
                  ) : (
                    // Empty line = instrumental break. Swap the blank slot for the pulsing dots,
                    // faded only while this line is the active one, so they dissolve in as the vocals
                    // stop and out again when they resume — a smooth hand-off instead of a dead line.
                    <DotsWave
                      className={`transition-opacity duration-500 ease-out motion-reduce:transition-none ${
                        active ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  )}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  // Plain (untimed) lyrics: a clean, non-interactive scroll.
  return (
    <div className="relative h-full min-h-0 w-full overflow-y-auto overscroll-contain">
      <div className="flex flex-col gap-4 px-3 py-6 text-center">
        {lyrics.plain.map((line, i) => (
          <p key={i} className="text-lg font-medium leading-snug text-fg opacity-80 md:text-xl lg:text-2xl">
            {line}
          </p>
        ))}
      </div>
    </div>
  )
}
