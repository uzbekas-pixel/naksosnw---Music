import { engine } from '@/audio/engine'
import { audioGraphAllowed } from '@/audio/graph'
import { youtubeAudio } from '@/audio/youtube'
import { nextPosition } from '@/audio/queue'
import { isPreviewTrack, resolveFullLength, resolveStreamSrc, youtubeIdOf } from '@/services/discovery'
import { usePlayer } from '@/store/player'
import type { Track } from '@/data/types'

/**
 * Ahead-of-time warm-up for the track `Next` / `onEnded` will advance to.
 *
 * When the tab is backgrounded or the phone is locked the browser throttles timers *and* refuses a
 * fresh network round-trip the moment a track ends, so a cold next track stalls (or is skipped) right
 * when the user is not looking. Warming the upcoming source here — while the current track still has
 * a lead time — means DNS is resolved, the connection is open and the first bytes are already in the
 * HTTP cache by the time the engine swaps to it.
 *
 * A single hidden `<audio preload="auto">` element does the warming for a direct stream; it reuses
 * the same CORS mode as the engine so the browser cache entry is actually reusable. A YouTube track
 * instead pre-runs the resolution (the result is shared through the discovery URL cache) and warms
 * the URL it produced. Preview rows that will be upgraded to full-length resolve that full source
 * ahead of time too, while deliberate 30-second `isShortPreview` rows keep their preview URL.
 */

/** Hidden element that pulls the next track's bytes into the HTTP cache without ever playing. */
const warm = document.createElement('audio')
warm.preload = 'auto'
warm.setAttribute('playsinline', '')
warm.setAttribute('webkit-playsinline', '')
warm.hidden = true
document.body.appendChild(warm)

/** How close to the end (seconds) the warm-up is retried, in case the first attempt failed. */
const RETRY_WINDOW = 15

let warmedId: string | null = null
/** Monotonic token so a slow resolve for an old "next" can never warm over the current one. */
let warmSeq = 0
let stop: (() => void) | null = null

/** The track `Next` / `onEnded` would advance to, or null when this is the last one. */
function peekNext(): Track | null {
  const { queue, order, pos, repeat } = usePlayer.getState()
  // `repeat: 'one'` loops the current source natively — there is nothing new to warm.
  if (order.length === 0 || pos < 0 || repeat === 'one') return null
  const p = nextPosition(pos, order.length, repeat, false)
  if (p === null) return null
  return queue[order[p]] ?? null
}

/** Point the warm element at a URL (best-effort: a failure just means a colder next track). */
function warmUp(src: string, cors: boolean) {
  try {
    warm.crossOrigin = cors ? 'anonymous' : null
    warm.src = src
    warm.load()
  } catch { /* the element may be detached; nothing to do */ }
}

function clearWarm() {
  warmedId = null
  try {
    warm.pause()
    warm.removeAttribute('src')
    warm.crossOrigin = null
    warm.load()
  } catch { /* noop */ }
}

/**
 * Warm one track. Returns early when a newer prefetch has claimed `warmedId`, so only one hidden
 * audio element is ever loading and a stale resolution cannot overwrite the current next track.
 */
async function warmTrack(track: Track, seq: number): Promise<void> {
  // A preview row in a normal queue is upgraded to its full-length stream on play; resolve now so
  // background auto-advance does not need to run a catalogue search. Deliberate 30s Hits rows
  // (`isShortPreview`) stay on their instant preview URL.
  if (isPreviewTrack(track) && !track.isShortPreview) {
    const full = await resolveFullLength(track).catch(() => null)
    if (seq !== warmSeq || warmedId !== track.id) return
    if (full) {
      warmUp(full.url, audioGraphAllowed())
      return
    }
    // No full-length source: do not warm the 30-second preview URL in normal playback.
    clearWarm()
    return
  }

  const videoId = youtubeIdOf(track.id)
  if (!videoId) {
    warmUp(track.src, track.online === true && audioGraphAllowed())
    return
  }
  const url = await resolveStreamSrc(videoId).catch(() => null)
  if (url && seq === warmSeq && warmedId === track.id) warmUp(url, audioGraphAllowed())
}

function prefetch(track: Track | null): void {
  if (!track) {
    clearWarm()
    return
  }
  if (track.id === warmedId) return
  const seq = ++warmSeq
  warmedId = track.id
  void warmTrack(track, seq)
}

/** How long the pointer / focus must rest on a track before its stream is warmed. */
const HOVER_DELAY_MS = 120

let hoverTimer: number | undefined

/**
 * Warm a track the pointer or keyboard focus is resting on, so a click (or Enter) starts from an
 * already-open connection instead of a cold resolve. Debounced, so dragging across a list fires one
 * request rather than one per row. Unlike the next-track warm-up this is gated by its own sequence,
 * and it claims `warmedId`, so the regular warm-up re-warms the queued track as soon as playback
 * moves on.
 */
export function prefetchTrack(track: Track): void {
  if (hoverTimer !== undefined) window.clearTimeout(hoverTimer)
  hoverTimer = window.setTimeout(() => {
    hoverTimer = undefined
    const seq = ++warmSeq
    warmedId = track.id
    void warmTrack(track, seq)
  }, HOVER_DELAY_MS)
}

/** Retry the next-track warm-up when the active source nears its end. */
function maybeRetryNext(time: number, duration: number): void {
  if (!usePlayer.getState().current) return
  if (!Number.isFinite(duration) || duration <= 0 || duration - time > RETRY_WINDOW) return
  const next = peekNext()
  if (next && next.id !== warmedId) prefetch(next)
}

/** Start watching the queue: warm the upcoming track on every change and again near the end. */
export function initPrefetch(): () => void {
  if (stop) return stop

  const offCurrent = usePlayer.subscribe((state, prev) => {
    if (state.current !== prev.current) prefetch(peekNext())
  })

  // Re-attempt as the current track nears its end, covering a warm-up that failed on the first try.
  const offEngineTime = engine.on('timeupdate', () => {
    maybeRetryNext(engine.currentTime, engine.duration)
  })
  // The hidden iframe fallback has its own ticking clock, so cover background playback there too.
  const offYouTubeTime = youtubeAudio.on('timeupdate', () => {
    if (youtubeAudio.activeVideoId === null) return
    maybeRetryNext(youtubeAudio.currentTime, youtubeAudio.duration)
  })

  prefetch(peekNext())

  stop = () => {
    offCurrent()
    offEngineTime()
    offYouTubeTime()
    clearWarm()
    stop = null
  }
  return stop
}

// Dev only: drop the warm element so a hot reload doesn't stack hidden audio elements.
if (import.meta.hot) import.meta.hot.dispose(() => stop?.())
