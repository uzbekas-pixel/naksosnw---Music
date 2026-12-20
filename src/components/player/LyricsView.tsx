import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react'
import { TrashIcon } from '@/components/icons'
import { QuoteIcon } from '@/components/icons-extra'
import { LyricsShareSheet } from '@/components/share/LyricsShareSheet'
import { useT } from '@/lib/i18n'
import {
  buildWordSweepWindows,
  computeAutoSyncOffset,
  deleteCachedLyrics,
  deleteSubmittedLyrics,
  estimateLineVocalDuration,
  fetchLyrics,
  normalizeLyricsTiming,
  previewOffsetSeconds,
  readAutoSyncOffset,
  readCachedLyrics,
  readSubmittedLyrics,
  refineWithEnvelope,
  submitLyrics,
  writeAutoSyncOffset,
  writeCachedLyrics,
} from '@/services/lyrics'
import type { LyricLine, LyricWord, Lyrics, WordSweepWindow } from '@/services/lyrics'
import { scanEnergy } from '@/audio/scan'
import { useIsAdmin } from '@/hooks/useIsAdmin'
import { useLocalTracks } from '@/store/localTracks'
import {
  isYouTubeFallbackActive,
  livePlaybackPaused,
  livePlaybackRate,
  livePlaybackTime,
  usePlayer,
} from '@/store/player'
import { useProgress } from '@/store/progress'
import type { Track } from '@/data/types'
import { AddLyricsSheet } from './AddLyricsSheet'

type Status = 'loading' | 'ready' | 'empty' | 'error'

/** Add-lyrics flow: idle → paste (compose) → live preview → thank-you. */
type Phase = 'idle' | 'compose' | 'preview' | 'thanks'

interface State {
  lyrics: Lyrics | null
  status: Status
}

/**
 * One karaoke row: a single line, or a run of identical back-to-back lines collapsed into one row.
 * `times` keeps every occurrence so the highlight follows the real song progression all the way
 * through a repeated chorus instead of sticking on the first instance; `times.length` drives the
 * `×N` repetition badge.
 */
interface LyricRow {
  /** Earliest occurrence, in seconds — the scroll anchor and row sort key. */
  time: number
  /** Every occurrence in this run, ascending (length > 1 means the line repeats). */
  times: number[]
  /** Optional word timings for each occurrence, aligned with `times`. */
  wordLines: (LyricWord[] | undefined)[]
  text: string
}

/** A sweepable rendering token: a word plus its trailing spacing. */
interface SweepToken {
  text: string
  time?: number
  end?: number
}

/** How long the auto-scroll stays paused after the user scrolls the lyrics by hand. */
const RESUME_MS = 4000

/**
 * Apple-Music-style fade: the first and last visible lines dissolve into the panel edge instead of
 * being clipped. The `-webkit-` twin keeps Safari in line with the standard property.
 */
const FADE_MASK = 'lyrics-edge-fade'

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

/** Small activation tolerance so a line never jumps noticeably ahead of the vocal. */
const SYNC_EARLY_TOLERANCE = 0.02

/** Index of the last row whose timestamp has been reached (-1 before the first row). */
function activeRowIndex(rows: LyricRow[], time: number): number {
  let lo = 0
  let hi = rows.length - 1
  let idx = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (rows[mid].time <= time + SYNC_EARLY_TOLERANCE) {
      idx = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return idx
}

/** Index of the current occurrence in a repeated row's `times` (defaults to the first). */
function activeOccurrenceIndex(times: number[], time: number): number {
  let idx = 0
  for (let i = 0; i < times.length; i++) {
    if (times[i] <= time + SYNC_EARLY_TOLERANCE) idx = i
    else break
  }
  return idx
}

/** Neutral `useLiveSync` result: no active row and no intro countdown. */
const NO_SYNC = { index: -1, intro: -1, occurrence: -1 }

/**
 * Karaoke follow clock. The `<audio>` element's own `timeupdate` fires only ~4×/sec, so reading the
 * progress store makes the highlight visibly lag the sung words. This samples the *live* playhead on
 * every animation frame instead — `effectiveTime = livePlaybackTime() + offset` — and commits React
 * state only when the active row, repeat occurrence, or intro countdown changes, so the panel
 * re-renders on line changes rather than every frame. The same live time is passed to `onFrame` so
 * word progress can update CSS variables directly, without per-frame React renders.
 *
 * `offset` shifts the playhead for a "30s Hits" clip, which opens on the hook rather than at 0:00, so
 * the full song's timestamped lyrics line up with the segment that is singing; it is 0 for every
 * full-length track, leaving their sync untouched. `rows` and `offset` are both track-scoped, so a
 * track switch (a fresh mount) always starts the clock clean.
 */
function computeSync(rows: LyricRow[], offset: number): { index: number; intro: number; occurrence: number } {
  const time = Math.max(0, livePlaybackTime() + offset)
  const index = activeRowIndex(rows, time)
  const occurrence = index >= 0 ? activeOccurrenceIndex(rows[index].times, time) : -1
  // Intro stage: 0 = dots (still > lead seconds out), 3/2/1 = countdown, -1 = first line reached.
  let intro = -1
  const firstTime = rows[0]?.time
  if (firstTime !== undefined) {
    const left = firstTime - time
    if (left > 0) intro = left <= COUNTDOWN_LEAD ? Math.ceil(left) : 0
  }
  return { index, intro, occurrence }
}

function useLiveSync(
  rows: LyricRow[] | null,
  offset: number,
  onFrame?: (time: number, index: number, occurrence: number, rate: number) => void,
): { index: number; intro: number; occurrence: number } {
  // The stored highlight is tagged with the exact rows/offset it was computed for. The initial state
  // already resolves the current line from the live playhead, so opening lyrics jumps straight to
  // the active line on the very first paint instead of starting at NO_SYNC and snapping one frame
  // later. A mismatch (a new track or preview offset) still derives NO_SYNC immediately, so the
  // previous song's active line can never bleed through.
  const [clock, setClock] = useState<{
    rows: LyricRow[] | null
    offset: number
    sync: { index: number; intro: number; occurrence: number }
  }>(() => ({
    rows,
    offset,
    sync: rows && rows.length > 0 ? computeSync(rows, offset) : NO_SYNC,
  }))
  const clockRef = useRef(clock)
  const onFrameRef = useRef(onFrame)
  useEffect(() => {
    onFrameRef.current = onFrame
  }, [onFrame])
  useEffect(() => {
    if (!rows || rows.length === 0) return
    let frame = 0
    let lastTime = Number.NaN
    let lastIndex = -2
    let lastOccurrence = -2
    const sample = () => {
      const rawRate = livePlaybackRate()
      const paused = livePlaybackPaused() || rawRate <= 0
      // Media time advances at the element's playbackRate, so progress speed follows speed changes
      // automatically. When paused it stays still: skip redundant frame writes, but still apply
      // once after a seek while paused so the sweep lands on the new position cleanly.
      const rate = paused ? 0 : rawRate
      const time = Math.max(0, livePlaybackTime() + offset)
      const { index, intro, occurrence } = computeSync(rows, offset)
      // Commit React state only on an actual highlight/countdown change. Checking the latest
      // committed clock in a ref first means the 60 fps rAF loop and `timeupdate` ticks never call
      // setState while the active line stays the same.
      const prev = clockRef.current
      if (
        prev.rows !== rows ||
        prev.offset !== offset ||
        prev.sync.index !== index ||
        prev.sync.intro !== intro ||
        prev.sync.occurrence !== occurrence
      ) {
        const next = { rows, offset, sync: { index, intro, occurrence } }
        clockRef.current = next
        setClock(next)
      }
      const unchangedWhilePaused =
        paused && time === lastTime && index === lastIndex && occurrence === lastOccurrence
      if (!unchangedWhilePaused) onFrameRef.current?.(time, index, occurrence, rate)
      lastTime = time
      lastIndex = index
      lastOccurrence = occurrence
    }
    const tick = () => {
      sample()
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    // Seek updates the progress store immediately; sample once so word progress resets without
    // waiting for the next animation frame.
    const unsubscribe = useProgress.subscribe(() => sample())
    return () => {
      cancelAnimationFrame(frame)
      unsubscribe()
    }
  }, [rows, offset])
  if (!rows || rows.length === 0) return NO_SYNC
  return clock.rows === rows && clock.offset === offset ? clock.sync : NO_SYNC
}

/**
 * Run a calibration/scan pass without disturbing the listener: remember the exact playhead and play
 * state, let the pass seek freely, then snap back to where the user was.
 */
async function withPlaybackPreserved<T>(pass: () => Promise<T>): Promise<T> {
  const player = usePlayer.getState()
  const savedTime = useProgress.getState().currentTime
  const wasPlaying = player.status === 'playing'
  player.pause()
  try {
    return await pass()
  } finally {
    const live = usePlayer.getState()
    live.seek(savedTime)
    if (wasPlaying) live.play()
  }
}

/** Split a plain line into word tokens that keep their trailing spacing for exact layout. */
function splitTokens(text: string): SweepToken[] {
  return (text.match(/\S+\s*/g) ?? []).map((part) => ({ text: part }))
}

/** Word tokens for one occurrence: enhanced-LRC timings when present, else whole-line words. */
function tokensForRow(row: LyricRow, occurrence: number): SweepToken[] {
  const timed = row.wordLines[occurrence]
  if (timed && timed.length > 0) return timed
  return splitTokens(row.text)
}

/** Start/end times for one row occurrence: next repeat, next row, or an estimated duration. */
function lineBounds(rows: LyricRow[], index: number, occurrence: number): { start: number; end: number } {
  const row = rows[index]
  const start = row.times[occurrence] ?? row.time
  const nextSame = row.times[occurrence + 1]
  const nextRow = rows[index + 1]?.time
  const next = nextSame ?? nextRow
  if (next !== undefined && next > start) return { start, end: next }
  const estimate = Math.max(1.2, Math.min(10, estimateLineVocalDuration(tokensForRow(row, occurrence))))
  return { start, end: start + estimate }
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** Case/whitespace-insensitive key so cosmetic differences don't split a repeated line apart. */
function lineKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Collapse runs of identical back-to-back lines into one row. A chorus written once in the raw LRC
 * but sung twice (two timestamps) becomes a single row carrying both times, so the panel shows the
 * line once with a `×2` badge while the highlight still spans the whole repeat. Empty lines
 * (instrumental breaks) are never merged, so each keeps its own slot and dots.
 */
function buildRows(lines: LyricLine[]): LyricRow[] {
  const rows: LyricRow[] = []
  for (const line of lines) {
    const prev = rows[rows.length - 1]
    const key = lineKey(line.text)
    if (prev && key && key === lineKey(prev.text)) {
      prev.times.push(line.time)
      prev.wordLines.push(line.words)
      continue
    }
    rows.push({ time: line.time, times: [line.time], wordLines: [line.words], text: line.text })
  }
  return rows
}

interface LyricRowItemProps {
  index: number
  row: LyricRow
  active: boolean
  occurrence: number
  wordRefs: RefObject<(HTMLSpanElement | null)[]>
  registerRow: (index: number, element: HTMLButtonElement | null) => void
  onSeekRow: (row: LyricRow) => void
}

/**
 * One memoized lyric row. Only the previous and the next active row receive new props when the
 * highlight moves; every other row keeps the same props and skips rendering. The visual change
 * uses a fixed text layout with a GPU-only scale/opacity transition, so line changes never trigger
 * text-size or wrapping reflow.
 */
const LyricRowItem = memo(function LyricRowItem({
  index,
  row,
  active,
  occurrence,
  wordRefs,
  registerRow,
  onSeekRow,
}: LyricRowItemProps) {
  const setRowRef = useCallback(
    (element: HTMLButtonElement | null) => registerRow(index, element),
    [index, registerRow],
  )
  const handleClick = useCallback(() => onSeekRow(row), [onSeekRow, row])
  const repeats = row.times.length
  const tokens = active && row.text ? tokensForRow(row, occurrence) : []
  return (
    <button
      ref={setRowRef}
      type="button"
      onClick={handleClick}
      data-active={active ? 'true' : 'false'}
      aria-current={active ? 'true' : undefined}
      className={`lyric-row block w-full py-2 text-center font-bold md:py-2.5 ${
        active ? 'text-fg' : 'text-dim max-md:text-fg/70'
      }`}
    >
      <span className="lyric-row__inner inline-flex flex-wrap items-baseline justify-center text-center">
        {row.text ? (
          // A repeated line is drawn once; the `×N` badge keeps the repeat explicit while
          // the highlight spans every occurrence (see `buildRows`).
          <>
            {active ? (
              tokens.map((token, k) => (
                <span
                  key={`${index}-${occurrence}-${k}`}
                  className="relative inline-block whitespace-pre-wrap"
                >
                  <span className="lyric-glow text-fg/55 md:text-fg/40">{token.text}</span>
                  <span
                    ref={(el) => {
                      if (el) wordRefs.current[k] = el
                    }}
                    aria-hidden="true"
                    className="lyric-word-fill pointer-events-none absolute inset-0 whitespace-pre-wrap"
                  >
                    {token.text}
                  </span>
                </span>
              ))
            ) : (
              <span>{row.text}</span>
            )}
            {repeats > 1 && (
              <span
                className={`ml-2.5 text-[0.55em] font-bold tnum ${active ? 'text-accent/80' : 'text-dim/60'}`}
              >
                ×{repeats}
              </span>
            )}
          </>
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
      </span>
    </button>
  )
})

/**
 * Synced-lyrics panel. Fetches once per track from LRCLIB (cached in localStorage), follows the
 * playing position, keeps the active line centred, and seeks on tap. Mount it with
 * `key={track.id}` so cached lyrics are applied synchronously on the first render.
 */
export function LyricsView({
  track,
  onSurfaceTap,
}: {
  track: Track
  /** Fired when the user taps empty lyric space (not a lyric row or action button). */
  onSurfaceTap?: () => void
}) {
  const t = useT()
  const seek = usePlayer((s) => s.seek)

  // Tap-to-toggle for the compact mobile controls: ignore taps that land on a lyric row,
  // share/delete pill, or any interactive control so existing actions never change.
  const handleSurfaceClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!onSurfaceTap) return
    const target = event.target
    if (target instanceof Element && target.closest('button, a, input, textarea, [role="slider"]')) {
      return
    }
    onSurfaceTap()
  }

  const [state, setState] = useState<State>(() => {
    const cached = readCachedLyrics(track.id)
    if (cached) return { lyrics: cached, status: 'ready' }
    // A previously shared submission (matched by normalised track key) counts as already found.
    const submitted = readSubmittedLyrics(track.title, track.artist)
    if (submitted) return { lyrics: submitted.lyrics, status: 'ready' }
    return { lyrics: null, status: 'loading' }
  })
  const [reloadKey, setReloadKey] = useState(0)


  // Add-lyrics flow state: the paste panel, the generated draft, and the text kept for re-editing.
  const [phase, setPhase] = useState<Phase>('idle')
  const [draft, setDraft] = useState<Lyrics | null>(null)
  const [draftText, setDraftText] = useState('')

  // Admin moderation: only where the Admin Panel itself is reachable, plus a two-tap confirmation.
  const isAdmin = useIsAdmin()
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  // Lyrics share card builder (1–4 quoted lines rendered to a PNG).
  const [showCard, setShowCard] = useState(false)

  // The panel is meant to be remounted per track (see `key={current.id}` in NowPlayingModal), which
  // resets everything for free. This keeps it correct even if one instance is ever reused across
  // tracks: the instant the active track changes we drop the previous song's lyrics, highlight and
  // drafts, so a stale line — or a preview offset carried over — can never bleed into the new song.
  const [renderedId, setRenderedId] = useState(track.id)
  if (renderedId !== track.id) {
    setRenderedId(track.id)
    const cached = readCachedLyrics(track.id)
    const submitted = cached ? undefined : readSubmittedLyrics(track.title, track.artist)
    setState(
      cached
        ? { lyrics: cached, status: 'ready' }
        : submitted
          ? { lyrics: submitted.lyrics, status: 'ready' }
          : { lyrics: null, status: 'loading' },
    )
    setPhase('idle')
    setDraft(null)
    setDraftText('')
  }

  const liveDuration = useProgress((s) => s.duration)
  const durationReady = useProgress((s) => s.durationReady)
  // The actual audio duration is authoritative once metadata is ready. A stale metadata hint makes
  // auto-timed lyrics finish early (scrolling ahead of the audio) and shifts the active line. Short
  // previews keep the full-song duration so the chorus offset is computed against the full timeline.
  const hintDuration = track.duration && track.duration > 0 ? track.duration : 0
  const realDuration = durationReady && liveDuration > 0 ? liveDuration : 0
  const durationForTiming = track.isShortPreview
    ? hintDuration || realDuration || liveDuration
    : realDuration || hintDuration || liveDuration

  useEffect(() => {
    // The cache (or a submitted set) already resolved this track — nothing to fetch.
    if (readCachedLyrics(track.id)) return
    if (readSubmittedLyrics(track.title, track.artist)) return
    let cancelled = false
    void fetchLyrics({
      trackName: track.title,
      artistName: track.artist,
      duration: track.isShortPreview ? hintDuration : realDuration || hintDuration,
      isShortPreview: track.isShortPreview,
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
  }, [track.id, track.title, track.artist, hintDuration, realDuration, track.isShortPreview, reloadKey])

  const { lyrics, status } = state

  // While previewing/submitting, the panel renders the generated draft; otherwise the fetched lyrics.
  const activeLyrics = phase === 'preview' || phase === 'thanks' ? draft : lyrics
  // Normalise provider timing for the real track duration: reject mismatched versions, clamp drift
  // and keep word timestamps inside their lines. Cached lyrics pass through the same guard.
  const playbackLyrics = useMemo(
    () =>
      activeLyrics
        ? normalizeLyricsTiming(activeLyrics, durationForTiming, { isShortPreview: track.isShortPreview })
        : activeLyrics,
    [activeLyrics, durationForTiming, track.isShortPreview],
  )
  // Rows collapse back-to-back repeats; stable per track (the panel is remounted via `key`).
  const rows = useMemo<LyricRow[] | null>(
    () => (playbackLyrics && playbackLyrics.synced.length > 0 ? buildRows(playbackLyrics.synced) : null),
    [playbackLyrics],
  )

  // A "30s Hits" clip opens on the hook, not at 0:00, so the full song's lyrics are matched to the
  // sung segment by shifting the playhead: a line becomes active at `effectiveTime = currentTime +
  // previewOffset` (see `previewOffsetSeconds`, which clamps the offset inside `[0, duration - 30]`).
  // Guarded by `isShortPreview`, so it is 0 for every full-length track and never shifts their sync,
  // and it is recomputed from the active track's own lyrics/duration — a track switch (a fresh mount)
  // resets it outright, so no offset ever bleeds across songs.
  const previewOffset = useMemo(
    () =>
      track.isShortPreview && playbackLyrics ? previewOffsetSeconds(playbackLyrics.synced, durationForTiming) : 0,
    [track.isShortPreview, playbackLyrics, durationForTiming],
  )

  // Automatic intro-delay offset, cached per track. Derived during render from the same inputs so
  // the first painted lyrics frame is already aligned, and the stored value never depends on a
  // later state update. It is computed without touching playback: no pause, seek, or energy scan.
  const autoSyncOffset = useMemo(() => {
    const cached = readAutoSyncOffset(track.id)
    if (cached !== undefined) return cached
    if (track.isShortPreview || !playbackLyrics || playbackLyrics.synced.length === 0) return 0
    if (!durationReady || !(liveDuration > 0)) return 0
    return computeAutoSyncOffset(playbackLyrics, liveDuration)
  }, [track.id, track.isShortPreview, playbackLyrics, durationReady, liveDuration])

  const wordRefs = useRef<(HTMLSpanElement | null)[]>([])
  const renderedKeyRef = useRef('')
  const sweepCacheRef = useRef<{
    rows: LyricRow[] | null
    key: string
    windows: WordSweepWindow[]
  }>({ rows: null, key: '', windows: [] })
  const applyWordSweep = useCallback(
    (time: number, index: number, occurrence: number) => {
      if (!rows || index < 0 || occurrence < 0) return
      const key = `${index}:${occurrence}`
      if (renderedKeyRef.current !== key) return
      const row = rows[index]
      if (!row || !row.text) return
      // Building the per-word schedule is only needed when the active row/occurrence changes;
      // cache it so the 60 fps frame loop only evaluates the current progress values.
      const cache = sweepCacheRef.current
      let windows = cache.windows
      if (cache.rows !== rows || cache.key !== key) {
        const bounds = lineBounds(rows, index, occurrence)
        windows = buildWordSweepWindows(tokensForRow(row, occurrence), bounds.start, bounds.end)
        sweepCacheRef.current = { rows, key, windows }
      }
      for (let i = 0; i < windows.length; i++) {
        const el = wordRefs.current[i]
        if (!el) continue
        const { start, end } = windows[i]
        const value = time <= start ? 0 : time >= end ? 1 : clamp01((time - start) / Math.max(0.04, end - start))
        const state = value <= 0 ? 'idle' : value >= 1 ? 'done' : 'active'
        if (el.dataset.sweep !== state) el.dataset.sweep = state
        el.style.setProperty('--p', `${(value * 100).toFixed(2)}%`)
      }
    },
    [rows],
  )

  // Active row + intro countdown, sampled from the live playhead every animation frame (see
  // `useLiveSync`) so the highlight tracks the sung words instead of the media element's ~4 Hz tick.
  // Positive autoSyncOffset means the playing audio has an extra intro, so the lyric clock lags
  // behind the playhead by that many seconds. Previews use their own positive previewOffset.
  const syncPlayheadShift = previewOffset - autoSyncOffset
  const { index: activeIndex, intro: introStage, occurrence: activeOccurrence } = useLiveSync(
    rows,
    syncPlayheadShift,
    applyWordSweep,
  )
  const activeKey = activeIndex >= 0 && activeOccurrence >= 0 ? `${activeIndex}:${activeOccurrence}` : ''

  // Apply the current sweep as soon as a new active line / repeat occurrence is committed, before
  // paint, so a track switch, repeat, or seek never shows an old highlight.
  useLayoutEffect(() => {
    renderedKeyRef.current = activeKey
    if (!activeKey || !rows) return
    applyWordSweep(livePlaybackTime() + syncPlayheadShift, activeIndex, activeOccurrence)
  }, [activeKey, rows, syncPlayheadShift, activeIndex, activeOccurrence, applyWordSweep])

  // Lines offered to the lyrics share card: the visible (non-empty) rows, or the plain lines.
  const shareLines = useMemo(() => {
    if (rows) return rows.map((row) => row.text.trim()).filter(Boolean)
    return playbackLyrics ? playbackLyrics.plain.map((line) => line.trim()).filter(Boolean) : []
  }, [rows, playbackLyrics])
  // Index of the active line inside `shareLines` (empty rows are skipped), or -1 when unknown.
  const activeLineIndex = useMemo(() => {
    if (!rows || activeIndex < 0) return -1
    let n = -1
    for (let i = 0; i <= activeIndex && i < rows.length; i++) {
      if (rows[i].text.trim()) n++
    }
    return n
  }, [rows, activeIndex])

  /** Seek to the next still-upcoming occurrence of a repeated row, else restart it from the top. */
  const seekRow = useCallback(
    (row: LyricRow) => {
      // Row times are lyric time; convert to the playing audio timeline for previews and intro delays.
      const now = livePlaybackTime() + syncPlayheadShift
      const target = row.times.find((time) => time > now + 0.05) ?? row.time
      seek(Math.max(0, target - previewOffset + autoSyncOffset))
    },
    [previewOffset, autoSyncOffset, syncPlayheadShift, seek],
  )

  // Add-lyrics handlers: paste → live preview → share, then save under the normalised track key.
  const startPreview = (text: string, generated: Lyrics) => {
    setDraftText(text)
    setDraft(generated)
    setPhase('preview')
    if (generated.synced.length === 0) return
    // Refine the generated draft automatically, with no manual calibration button in the UI.
    void withPlaybackPreserved(async () => {
      const envelope = isYouTubeFallbackActive() ? null : await scanEnergy(durationForTiming)
      const synced = refineWithEnvelope(generated.synced, durationForTiming, envelope)
      setDraft((current) => (current && current.synced === generated.synced ? { ...current, synced } : current))
    })
  }
  const shareDraft = () => {
    if (!draft || draft.synced.length === 0) return
    submitLyrics(track.title, track.artist, draft)
    writeCachedLyrics(track.id, draft)
    setState({ lyrics: draft, status: 'ready' })
    setPhase('thanks')
  }

  /**
   * Admin moderation: forget every stored lyric artifact for this track — the submission under its
   * normalised key and the cached copy — then drop the panel back to its clean "not found" state,
   * with a brief confirmation toast. Gated by admin access plus a two-tap confirmation so an
   * accidental tap can never wipe lyrics.
   */
  const deleteLyrics = () => {
    deleteSubmittedLyrics(track.title, track.artist)
    deleteCachedLyrics(track.id)
    setState({ lyrics: null, status: 'empty' })
    setDraft(null)
    setDraftText('')
    setPhase('idle')
    setConfirmingDelete(false)
    useLocalTracks.getState().notify('ok', t('lyrics.deleted'))
  }

  // Persist the automatic offset once the real audio duration is known. This only writes the
  // localStorage cache — it never touches the audio element, so playback stays continuous.
  useEffect(() => {
    if (phase !== 'idle' || track.isShortPreview) return
    if (!playbackLyrics || playbackLyrics.synced.length === 0) return
    if (readAutoSyncOffset(track.id) !== undefined) return
    if (!durationReady || !(liveDuration > 0)) return
    writeAutoSyncOffset(track.id, computeAutoSyncOffset(playbackLyrics, liveDuration))
  }, [phase, track.id, track.isShortPreview, playbackLyrics, liveDuration, durationReady])

  const containerRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeRef = useRef(-1)
  const autoScroll = useRef(true)
  const resumeTimer = useRef<number>(0)
  const scrollFrame = useRef(0)
  const centeredOnce = useRef(false)

  const registerRow = useCallback((index: number, element: HTMLButtonElement | null) => {
    rowRefs.current[index] = element
  }, [])
  const cancelScrollAnimation = useCallback(() => {
    if (scrollFrame.current) {
      cancelAnimationFrame(scrollFrame.current)
      scrollFrame.current = 0
    }
  }, [])

  // Measured height of the scroller. It scales the top/bottom pad below (see `ACTIVE_RATIO`), so the
  // first and last lines can still reach their resting position and the karaoke block never drifts
  // or clips at the panel edges. Measured in a layout effect (before paint) and kept in sync on resize.
  const [panelHeight, setPanelHeight] = useState(0)
  useLayoutEffect(() => {
    const el = containerRef.current
    // The scroller only exists once synced rows are rendered, so measure after that point.
    if (!el || !rows) return
    const measure = () => {
      const next = el.clientHeight
      setPanelHeight((prev) => (prev === next ? prev : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [rows])

  // Scroll the container itself (never the sheet behind it) so the active line rests at `ACTIVE_RATIO`.
  // A single rAF interpolation owns the scroll position; a new target cancels the old animation so
  // overlapping smooth scrolls never fight each other. No CSS smooth-scroll is used.
  const center = useCallback(
    (index: number, immediate = false) => {
      const el = containerRef.current
      const row = rowRefs.current[index]
      if (!el || !row) return
      cancelScrollAnimation()
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
      const target = Math.max(
        0,
        Math.min(maxScroll, row.offsetTop + row.clientHeight / 2 - el.clientHeight * ACTIVE_RATIO),
      )
      const start = el.scrollTop
      const delta = target - start
      if (immediate || Math.abs(delta) < 0.5) {
        el.scrollTop = target
        return
      }
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        el.scrollTop = target
        return
      }
      const duration = Math.min(520, Math.max(280, 240 + Math.abs(delta) * 0.35))
      const startedAt = performance.now()
      const step = (now: number) => {
        const progress = Math.min(1, Math.max(0, (now - startedAt) / duration))
        const eased = 1 - Math.pow(1 - progress, 3)
        el.scrollTop = start + delta * eased
        if (progress < 1) {
          scrollFrame.current = requestAnimationFrame(step)
        } else {
          scrollFrame.current = 0
        }
      }
      scrollFrame.current = requestAnimationFrame(step)
    },
    [cancelScrollAnimation],
  )

  // A manual touch/wheel scroll cancels the running interpolation and pauses auto-scroll; after a
  // short idle delay it resumes cleanly by easing back to the active line. Touching a lyric row
  // itself is left alone so tap-to-seek still recentres immediately.
  useEffect(() => {
    const el = containerRef.current
    if (!el || !rows) return
    autoScroll.current = true
    const pause = (event: Event) => {
      if (event.type === 'pointerdown') {
        const target = event.target
        if (target instanceof Element && target.closest('.lyric-row')) return
      }
      autoScroll.current = false
      cancelScrollAnimation()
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
      cancelScrollAnimation()
    }
  }, [rows, center, cancelScrollAnimation])

  useEffect(() => {
    activeRef.current = activeIndex
    if (activeIndex < 0 || !autoScroll.current) return
    // The first placement jumps straight to the active line (no animated travel from the top);
    // later line changes and height updates ease as usual. Wait for the measured panel height so
    // the initial jump cannot land at a wrong offset and snap afterwards.
    const immediate = !centeredOnce.current
    if (immediate && panelHeight <= 0) return
    center(activeIndex, immediate)
    centeredOnce.current = true
  }, [activeIndex, panelHeight, rows, center])

  let body: ReactNode
  if (status === 'loading' && phase === 'idle') {
    body = (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        aria-label={t('lyrics.loading')}
        className="mx-auto flex h-full w-full max-w-3xl flex-col items-center justify-center gap-4 px-14 sm:px-16 md:px-16 lg:px-20 xl:px-24"
      >
        <span className="sr-only">{t('lyrics.loading')}</span>
        <div className="flex w-full flex-col items-center gap-3.5" aria-hidden="true">
          {[64, 48, 72, 42, 58].map((width, i) => (
            <span
              key={i}
              className="block h-3.5 animate-pulse rounded-full bg-fg/10 motion-reduce:animate-none"
              style={{ width: `${width}%` }}
            />
          ))}
        </div>
      </div>
    )
  } else if ((status !== 'ready' || !lyrics) && phase !== 'preview' && phase !== 'thanks') {
    // Missing lyrics. Offer the paste-only flow; a failed lookup still gets a retry.
    body = (
      <div className="flex h-full w-full flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm text-dim">{t('lyrics.none')}</p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPhase('compose')}
            className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-on-accent"
          >
            {t('lyrics.add')}
          </button>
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
      </div>
    )
  } else if (rows) {
    body = (
      <div
        ref={containerRef}
        onClick={handleSurfaceClick}
        className={`relative h-full min-h-0 w-full overflow-y-auto overscroll-contain ${FADE_MASK}`}
      >
        <div
          className="mx-auto flex w-full max-w-3xl flex-col gap-2.5 px-14 text-center sm:gap-3 sm:px-16 md:gap-3 md:px-16 lg:px-20 xl:px-24"
          // Pad the flow so the first/last lines can reach their resting position at `ACTIVE_RATIO`
          // (higher than centre, leaving more room for upcoming lines below). The intro indicator is
          // the first child, in the flow above line 1, so the dots/countdown own their own slot and
          // never overlap the lyrics.
          style={{ paddingTop: panelHeight * ACTIVE_RATIO, paddingBottom: panelHeight * (1 - ACTIVE_RATIO) }}
        >
          {introStage >= 0 && <IntroIndicator stage={introStage} />}
          {rows.map((row, i) => (
            <LyricRowItem
              key={`${row.time}-${i}`}
              index={i}
              row={row}
              active={i === activeIndex}
              occurrence={i === activeIndex && activeOccurrence >= 0 ? activeOccurrence : 0}
              wordRefs={wordRefs}
              registerRow={registerRow}
              onSeekRow={seekRow}
            />
          ))}
        </div>
      </div>
    )
  } else if (playbackLyrics) {
    // Plain (untimed) lyrics: a clean, non-interactive scroll with the same edge fade.
    body = (
      <div
        onClick={handleSurfaceClick}
        className={`relative h-full min-h-0 w-full overflow-y-auto overscroll-contain ${FADE_MASK}`}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-14 pb-20 pt-10 text-center sm:px-16 md:px-16 lg:px-20 xl:px-24">
          {playbackLyrics.plain.map((line, i) => (
            <p
              key={i}
              className="text-xl font-bold leading-[1.4] text-fg opacity-85 md:text-[clamp(1.35rem,2.1vw,2.25rem)]"
            >
              {line}
            </p>
          ))}
        </div>
      </div>
    )
  } else {
    body = (
      <div className="grid h-full w-full place-items-center px-6 text-center">
        <p className="text-sm text-dim">{t('lyrics.none')}</p>
      </div>
    )
  }

  return (
    <div className="relative h-full w-full">
      {body}

      {/* Top-right actions: the lyrics share card (whenever lyrics are available), plus the
          admin-only moderation pill with its two-tap confirmation. */}
      <div className="absolute right-2 top-2 z-20 flex flex-col items-end gap-2">
        {phase === 'idle' && shareLines.length > 0 && (
          <button
            type="button"
            onClick={() => setShowCard(true)}
            aria-label={t('lyrics.card')}
            title={t('lyrics.card')}
            className="glass flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs text-dim transition-colors hover:text-accent"
          >
            <QuoteIcon size={14} />
            <span className="hidden md:inline">{t('lyrics.card')}</span>
          </button>
        )}

        {isAdmin && phase === 'idle' && lyrics && (
          <div>
            {confirmingDelete ? (
              <div className="glass animate-fade flex items-center gap-2 rounded-full py-1 pl-3 pr-1">
                <span className="text-xs text-fg">{t('lyrics.deleteConfirm')}</span>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="rounded-full border border-line px-2.5 py-1 text-xs text-fg transition-colors hover:bg-raised"
                >
                  {t('action.cancel')}
                </button>
                <button
                  type="button"
                  onClick={deleteLyrics}
                  className="rounded-full bg-accent px-2.5 py-1 text-xs font-medium text-on-accent"
                >
                  {t('lyrics.delete')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                aria-label={t('lyrics.delete')}
                title={t('lyrics.delete')}
                className="glass flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs text-dim transition-colors hover:text-accent"
              >
                <TrashIcon size={14} />
                <span className="hidden md:inline">{t('lyrics.delete')}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Preview bar: the generated lyrics render live above and auto-calibrate in the background. */}
      {rows && phase === 'preview' && (
        <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-2 bg-gradient-to-b from-base/95 via-base/70 to-transparent px-3 pb-8 pt-2">
          <button
            type="button"
            onClick={() => setPhase('compose')}
            className="shrink-0 text-xs text-dim transition-colors hover:text-fg"
          >
            {t('action.back')}
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-[11px] text-dim">{t('lyrics.previewHint')}</span>
          <button
            type="button"
            onClick={shareDraft}
            className="shrink-0 rounded-full bg-accent px-3 py-1 text-xs font-medium text-on-accent"
          >
            {t('lyrics.share')}
          </button>
        </div>
      )}

      {/* Thank-you after a successful share. */}
      {phase === 'thanks' && (
        <div className="absolute inset-0 z-10 grid place-items-center bg-base/70 p-6 backdrop-blur-sm">
          <div className="glass animate-fade flex max-w-xs flex-col items-center gap-2 rounded-md px-6 py-5 text-center">
            <p className="text-base font-semibold text-fg">{t('lyrics.thanks')}</p>
            <p className="text-xs leading-relaxed text-dim">{t('lyrics.thanksBody')}</p>
            <button
              type="button"
              onClick={() => setPhase('idle')}
              className="mt-1 rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-on-accent"
            >
              {t('lyrics.done')}
            </button>
          </div>
        </div>
      )}

      {phase === 'compose' && (
        <AddLyricsSheet
          duration={durationForTiming}
          initialText={draftText}
          onClose={() => setPhase('idle')}
          onPreview={startPreview}
        />
      )}

      {/* Lyrics share card: pick 1–4 lines and export a PNG. Pre-selects the active line + neighbours. */}
      {showCard && (
        <LyricsShareSheet
          track={track}
          lines={shareLines}
          activeIndex={activeLineIndex}
          onClose={() => setShowCard(false)}
        />
      )}
    </div>
  )
}
