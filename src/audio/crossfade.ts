import { engine } from '@/audio/engine'
import { activateAudioGraph, attachSecondaryElement, audioGraphAllowed, beginCrossfade, endCrossfade } from '@/audio/graph'
import { nextPosition } from '@/audio/queue'
import { activeSourceUrl, usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'

/**
 * Smart crossfade: near the end of the active track the outgoing tail keeps playing on a second
 * audio element while the primary element switches to the next track, then both ramp against each
 * other. Real overlap (no silence gap), all routed through the single shared Web Audio graph.
 */

const tail = document.createElement('audio')
tail.preload = 'auto'
tail.setAttribute('playsinline', '')
tail.setAttribute('webkit-playsinline', '')
tail.hidden = true
document.body.appendChild(tail)

let active = false      // a fade is currently running
let running = false     // guard against overlapping async setups
let advancing = false   // true only for the fade's own next() call
let cooldownUntil = 0
let endTimer = 0

function canCrossfade(): boolean {
  const seconds = useSettings.getState().crossfade
  if (seconds <= 0) return false
  if (active || running || Date.now() < cooldownUntil) return false
  const player = usePlayer.getState()
  if (!player.current || player.status !== 'playing') return false
  if (player.repeat === 'one') return false // looping the same track, nothing to blend into
  const duration = engine.duration
  if (!Number.isFinite(duration) || duration <= 0) return false
  const remaining = duration - engine.currentTime
  if (remaining <= 0 || remaining > seconds) return false
  if (nextPosition(player.pos, player.order.length, player.repeat, false) !== null) return true
  // No next track in the queue, but autoplay would flow into the library: blend into that first track.
  return player.hasAutoplayContinuation()
}

function finish() {
  active = false
  cooldownUntil = Date.now() + 1000
  endCrossfade()
  try {
    tail.pause()
    tail.removeAttribute('src')
    tail.load()
  } catch {
    // The element may already be torn down; nothing else to do.
  }
}

async function runCrossfade(): Promise<void> {
  const seconds = useSettings.getState().crossfade
  const outgoing = usePlayer.getState().current
  if (!outgoing || seconds <= 0) return

  // The Web Audio graph is required for a clean overlap; without it we fall back to a normal advance.
  if (!(await activateAudioGraph())) return
  if (!attachSecondaryElement(tail)) return

  // Keep playing the outgoing track's tail on the secondary element, from where the primary left off.
  try {
    // Match the primary element's CORS mode: it is what keeps a cross-origin preview audible once
    // it is routed through the shared Web Audio graph.
    tail.crossOrigin = outgoing.online === true && audioGraphAllowed() ? 'anonymous' : null
    // Use the resolved full-length source, not `outgoing.src`: a preview-backed row's `src` is its
    // 30-second preview clip, which must never play in normal playback.
    tail.src = activeSourceUrl() ?? outgoing.src
    tail.currentTime = engine.currentTime
    tail.volume = engine.el.volume
    await tail.play()
  } catch {
    return
  }
  // The listener moved on while the tail was starting: drop it instead of blending a stale track.
  if (usePlayer.getState().current !== outgoing) {
    finish()
    return
  }

  active = true
  // Primary goes silent and switches to the next track, then the two ramps cross over.
  beginCrossfade(seconds)
  advancing = true
  try {
    usePlayer.getState().next()
  } finally {
    advancing = false
  }

  if (endTimer) window.clearTimeout(endTimer)
  endTimer = window.setTimeout(finish, seconds * 1000 + 250)
}

/** Wire the crossfade trigger into the engine's time updates. Call once at startup. */
export function initCrossfade() {
  engine.on('timeupdate', () => {
    if (active || running || !canCrossfade()) return
    running = true
    void runCrossfade().finally(() => { running = false })
  })
  // A user pause (not the source swap during a fade) cancels the transition cleanly.
  engine.on('pause', () => {
    if (!active || engine.isSwitching) return
    if (endTimer) window.clearTimeout(endTimer)
    finish()
  })
  // Any user track change, pause or stop ends a running fade, so its tail never overlaps the new source.
  usePlayer.subscribe((state, prev) => {
    if (!active || advancing) return
    if (state.current !== prev.current || (state.status === 'paused' && prev.status !== 'paused')) {
      if (endTimer) window.clearTimeout(endTimer)
      finish()
    }
  })
}
