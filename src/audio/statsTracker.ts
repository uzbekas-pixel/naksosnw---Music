import { engine } from '@/audio/engine'
import { usePlayer } from '@/store/player'
import { useStats } from '@/store/stats'

/** How often accumulated playback seconds are written to the persisted store. */
const FLUSH_INTERVAL_MS = 10_000

let pending = 0
let lastTime = 0

function flush() {
  if (pending <= 0) return
  const seconds = pending
  pending = 0
  useStats.getState().addSeconds(seconds)
}

/**
 * Local listening metrics. Time is accumulated from `timeupdate` deltas so that seeking,
 * buffering and background throttling can never inflate it, and it is flushed periodically
 * (plus on pause/background) to keep localStorage writes cheap.
 */
export function startStatsTracking() {
  engine.on('timeupdate', () => {
    const now = engine.currentTime
    const delta = now - lastTime
    lastTime = now
    // Real playback only: ignore seeks (large jumps) and pauses (non-positive deltas).
    if (delta > 0 && delta < 2) pending += delta
  })
  engine.on('seeked', () => { lastTime = engine.currentTime })
  engine.on('loadedmetadata', () => { lastTime = engine.currentTime })
  engine.on('pause', flush)
  window.setInterval(flush, FLUSH_INTERVAL_MS)

  usePlayer.subscribe((state, prev) => {
    if (state.current && state.current !== prev.current) useStats.getState().recordPlay(state.current)
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
}
