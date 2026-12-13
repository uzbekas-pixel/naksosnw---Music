import { engine } from '@/audio/engine'
import { nextPosition } from '@/audio/queue'
import { resolveStreamSrc, youtubeIdOf } from '@/services/discovery'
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
 * A hidden `<audio preload="auto">` element does the warming for a direct stream; a YouTube track
 * (whose `src` is a short-lived resolved URL the player re-resolves anyway) instead pre-runs the
 * resolution and then warms the URL it produced.
 */

/** Hidden element that pulls the next track's bytes into the HTTP cache without ever playing. */
const warm = document.createElement('audio')
warm.preload = 'auto'
warm.setAttribute('playsinline', '')
warm.hidden = true
document.body.appendChild(warm)

/** How close to the end (seconds) the warm-up is retried, in case the first attempt failed. */
const RETRY_WINDOW = 15

let warmedId: string | null = null
let resolving = false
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
function warmUp(src: string) {
  try {
    warm.src = src
    warm.load()
  } catch { /* the element may be detached; nothing to do */ }
}

function clearWarm() {
  warmedId = null
  try {
    warm.pause()
    warm.removeAttribute('src')
    warm.load()
  } catch { /* noop */ }
}

async function prefetch(track: Track | null) {
  if (!track) {
    clearWarm()
    return
  }
  if (track.id === warmedId) return
  warmedId = track.id

  const videoId = youtubeIdOf(track.id)
  if (!videoId) {
    warmUp(track.src)
    return
  }
  // A single resolution at a time; the resolved URL is what actually gets buffered.
  if (resolving) return
  resolving = true
  const url = await resolveStreamSrc(videoId).catch(() => null)
  resolving = false
  // The user moved on while we were resolving: don't warm a track that is no longer next.
  if (url && warmedId === track.id) warmUp(url)
}

/** How long the pointer / focus must rest on a track before its stream is warmed. */
const HOVER_DELAY_MS = 120

let hoverTimer: number | undefined

/**
 * Warm a track the pointer or keyboard focus is resting on, so a click (or Enter) starts from an
 * already-open connection instead of a cold resolve. Debounced, so dragging across a list fires one
 * request rather than one per row. Unlike the next-track warm-up this is not gated on a resolution
 * already running — the hovered track is what the user is most likely to play next — and it claims
 * `warmedId`, so the regular warm-up re-warms the queued track as soon as playback moves on.
 */
export function prefetchTrack(track: Track): void {
  if (hoverTimer !== undefined) window.clearTimeout(hoverTimer)
  hoverTimer = window.setTimeout(() => {
    hoverTimer = undefined
    const videoId = youtubeIdOf(track.id)
    if (!videoId) {
      warmUp(track.src)
      return
    }
    warmedId = track.id
    void resolveStreamSrc(videoId)
      .then((url) => {
        if (url && warmedId === track.id) warmUp(url)
      })
      .catch(() => undefined)
  }, HOVER_DELAY_MS)
}

/** Start watching the queue: warm the upcoming track on every change and again near the end. */
export function initPrefetch(): () => void {
  if (stop) return stop

  const offCurrent = usePlayer.subscribe((state, prev) => {
    if (state.current !== prev.current) void prefetch(peekNext())
  })

  // Re-attempt as the current track nears its end, covering a warm-up that failed on the first try.
  const offTime = engine.on('timeupdate', () => {
    if (!usePlayer.getState().current) return
    const d = engine.duration
    if (!Number.isFinite(d) || d <= 0 || d - engine.currentTime > RETRY_WINDOW) return
    const next = peekNext()
    if (next && next.id !== warmedId) void prefetch(next)
  })

  void prefetch(peekNext())

  stop = () => {
    offCurrent()
    offTime()
    clearWarm()
    stop = null
  }
  return stop
}

// Dev only: drop the warm element so a hot reload doesn't stack hidden audio elements.
if (import.meta.hot) import.meta.hot.dispose(() => stop?.())
