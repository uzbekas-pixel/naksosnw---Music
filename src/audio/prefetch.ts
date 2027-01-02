import { engine } from '@/audio/engine'
import { audioGraphAllowed } from '@/audio/graph'
import { youtubeAudio } from '@/audio/youtube'
import { nextPosition, prevPosition } from '@/audio/queue'
import { isPreviewTrack, resolveFullLength, resolveStreamSrc, youtubeIdOf } from '@/services/discovery'
import { isTrackUnavailable } from '@/services/offlineCache'
import { usePlayer } from '@/store/player'
import type { Track } from '@/data/types'

/**
 * Ahead-of-time warm-up for track switching.
 *
 * The immediate next track (`Next` / `onEnded`) is fully warmed: its stream URL is resolved and a
 * hidden `<audio preload="auto">` pulls the first bytes into the HTTP cache. The tracks after it
 * and the previous track are pre-resolved in parallel without loading bytes, so a quick jump,
 * shuffle draw or Previous finds the URL (and shared in-flight lookup) already warm. Resolution
 * itself is deduplicated and cached in `services/discovery`, so play reuses whatever prefetch
 * already started and never races it twice.
 *
 * A track the pointer / keyboard focus rests on is warmed by its own hidden element, so hovering
 * never replaces the queue's next-track warm-up. Hidden elements never call `play()`, so they can
 * never create a second audio source.
 */

interface WarmSlot {
  el: HTMLAudioElement
  id: string | null
  seq: number
  controller: AbortController | null
}

function makeWarmElement(): HTMLAudioElement {
  const el = document.createElement('audio')
  el.preload = 'auto'
  el.setAttribute('playsinline', '')
  el.setAttribute('webkit-playsinline', '')
  el.hidden = true
  document.body.appendChild(el)
  return el
}

const nextSlot: WarmSlot = { el: makeWarmElement(), id: null, seq: 0, controller: null }
const hoverSlot: WarmSlot = { el: makeWarmElement(), id: null, seq: 0, controller: null }

/** How close to the end (seconds) the warm-up is retried, in case the first attempt failed. */
const RETRY_WINDOW = 15

function clearSlot(slot: WarmSlot): void {
  slot.id = null
  try {
    slot.el.onerror = null
    slot.el.onloadedmetadata = null
    slot.el.pause()
    slot.el.removeAttribute('src')
    slot.el.crossOrigin = null
    slot.el.load()
  } catch { /* the element may be detached; nothing to do */ }
}

/** Point a warm element at a URL (best-effort: a failure just means a colder track). */
function armSlot(slot: WarmSlot, src: string, cors: boolean, expectedDuration?: number): void {
  try {
    // A failed warm-up drops the slot id so the near-end retry can re-arm it instead of staying
    // stuck on a dead source. Never touches the active playback engine.
    slot.el.onerror = () => {
      if (slot.el.getAttribute('src') === src) {
        clearSlot(slot)
      }
    }
    slot.el.onloadedmetadata = () => {
      // Do not keep a wrong-length (extended/compilation) source warm: its tail can carry another
      // song, and playback applies the same duration guard before it accepts a stream.
      const actual = slot.el.duration
      if (
        expectedDuration &&
        expectedDuration >= 45 &&
        Number.isFinite(actual) &&
        actual > expectedDuration + Math.max(15, expectedDuration * 0.08)
      ) {
        clearSlot(slot)
      }
    }
    slot.el.crossOrigin = cors ? 'anonymous' : null
    slot.el.src = src
    slot.el.load()
  } catch { /* the element may be detached; nothing to do */ }
}

/** The playable URL for a track, using the same rules as the player (no 30s preview in queues). */
async function resolvePlayable(track: Track, signal?: AbortSignal): Promise<string | null> {
  if (isTrackUnavailable(track)) return null
  if (isPreviewTrack(track) && !track.isShortPreview) {
    const full = await resolveFullLength(track, signal).catch(() => null)
    return full?.url ?? null
  }
  const videoId = youtubeIdOf(track.id)
  if (!videoId) return track.src || null
  return resolveStreamSrc(videoId, undefined, signal).catch(() => null)
}

/** Resolve one track and warm its bytes. A stale token or abort leaves the slot untouched. */
async function warmSlot(slot: WarmSlot, track: Track, signal: AbortSignal, token: number): Promise<void> {
  const url = await resolvePlayable(track, signal)
  if (token !== slot.seq || signal.aborted) return
  if (!url) {
    // No full-length source: never warm a 30-second preview URL in normal playback. Forget the
    // failed id so the near-end retry can try the same track again instead of staying stuck.
    if (isPreviewTrack(track) && !track.isShortPreview) clearSlot(slot)
    if (slot.id === track.id) slot.id = null
    return
  }
  armSlot(slot, url, track.online === true && audioGraphAllowed(), track.duration)
}

function requestWarm(slot: WarmSlot, track: Track | null): void {
  if (!track) {
    slot.seq++
    slot.controller?.abort()
    slot.controller = null
    clearSlot(slot)
    return
  }
  if (slot.id === track.id) return
  slot.seq++
  const token = slot.seq
  slot.id = track.id
  slot.controller?.abort()
  const controller = new AbortController()
  slot.controller = controller
  void warmSlot(slot, track, controller.signal, token)
}

/** The tracks around the active position: next, the one after it, and the previous track. */
function upcomingTracks(): { next: Track | null; afterNext: Track | null; previous: Track | null } {
  const { queue, order, pos, repeat } = usePlayer.getState()
  if (order.length === 0 || pos < 0 || repeat === 'one') {
    return { next: null, afterNext: null, previous: null }
  }
  const at = (p: number | null): Track | null => (p === null ? null : queue[order[p]] ?? null)
  const nextP = nextPosition(pos, order.length, repeat, false)
  const next = at(nextP)
  const afterNext = nextP === null ? null : at(nextPosition(nextP, order.length, repeat, false))
  const prev = at(prevPosition(pos, order.length, repeat))
  return { next, afterNext, previous: prev && prev.id !== next?.id ? prev : null }
}

/** In-flight look-ahead lookups keyed by track id; a repeat prefetchNext for the same track is ignored. */
const lookControllers = new Map<string, AbortController>()

function cancelLookahead(): void {
  for (const controller of lookControllers.values()) controller.abort()
  lookControllers.clear()
}

/** Pre-resolve a track's URL without loading its bytes (fills the shared cache for a fast jump). */
function lookaheadResolve(track: Track | null): void {
  if (!track || lookControllers.has(track.id)) return
  const controller = new AbortController()
  lookControllers.set(track.id, controller)
  void resolvePlayable(track, controller.signal)
    .catch(() => null)
    .finally(() => {
      if (lookControllers.get(track.id) === controller) lookControllers.delete(track.id)
    })
}

/** Warm the upcoming tracks for the current queue position. */
function prefetchNext(): void {
  // Offline: skip network warm-up entirely; cached tracks load from the offline cache on play.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    requestWarm(nextSlot, null)
    cancelLookahead()
    return
  }
  const { next, afterNext, previous } = upcomingTracks()
  requestWarm(nextSlot, next)
  cancelLookahead()
  lookaheadResolve(afterNext)
  lookaheadResolve(previous)
}

/** How long the pointer / focus must rest on a track before its stream is warmed. */
const HOVER_DELAY_MS = 120

let hoverTimer: number | undefined

/**
 * Warm a track the pointer or keyboard focus is resting on, so a click (or Enter) starts from an
 * already-open connection instead of a cold resolve. Debounced, so dragging across a list fires
 * one request rather than one per row. Uses its own hidden element, so the queue's next-track
 * warm-up stays in place.
 */
export function prefetchTrack(track: Track): void {
  if (hoverTimer !== undefined) window.clearTimeout(hoverTimer)
  hoverTimer = window.setTimeout(() => {
    hoverTimer = undefined
    requestWarm(hoverSlot, track)
  }, HOVER_DELAY_MS)
}

/** Retry the next-track warm-up when the active source nears its end. */
function maybeRetryNext(time: number, duration: number): void {
  if (!usePlayer.getState().current) return
  if (!Number.isFinite(duration) || duration <= 0 || duration - time > RETRY_WINDOW) return
  const { next } = upcomingTracks()
  if (next && next.id !== nextSlot.id) prefetchNext()
}

let stop: (() => void) | null = null

/** Start watching the queue: warm the upcoming tracks on every change and again near the end. */
export function initPrefetch(): () => void {
  if (stop) return stop

  const offState = usePlayer.subscribe((state, prev) => {
    if (
      state.current !== prev.current ||
      state.order !== prev.order ||
      state.queue !== prev.queue ||
      state.pos !== prev.pos
    ) {
      prefetchNext()
    }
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

  // Re-warm the next track as soon as the connection comes back.
  const onOnline = () => prefetchNext()
  window.addEventListener('online', onOnline)

  prefetchNext()

  stop = () => {
    offState()
    offEngineTime()
    offYouTubeTime()
    window.removeEventListener('online', onOnline)
    if (hoverTimer !== undefined) window.clearTimeout(hoverTimer)
    hoverTimer = undefined
    cancelLookahead()
    requestWarm(nextSlot, null)
    requestWarm(hoverSlot, null)
    stop = null
  }
  return stop
}

// Dev only: drop the warm elements so a hot reload doesn't stack hidden audio elements.
if (import.meta.hot) import.meta.hot.dispose(() => stop?.())
