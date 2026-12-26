import { engine } from '@/audio/engine'
import { youtubeAudio } from '@/audio/youtube'
import { onScopeChange } from '@/lib/accountScope'
import { usePlayer } from '@/store/player'
import { useStats } from '@/store/stats'

/** How often accumulated playback seconds are written to the persisted store. */
const FLUSH_INTERVAL_MS = 10_000

let pending = 0
/** Final `currentTime` seen on the last sample, per source, so seeks can be told from playback. */
let lastEngineTime = 0
let lastYoutubeTime = 0
/** Track id of the last play already recorded, so one start counts once. */
let lastRecordedId: string | null = null

function flush() {
  if (pending <= 0) return
  const seconds = pending
  pending = 0
  useStats.getState().addSeconds(seconds)
}

/** Add a playback-time delta only when it looks like real playback (not a seek, pause or stall). */
function accumulate(now: number, previous: number): number {
  const delta = now - previous
  // Real playback only: ignore seeks (large jumps) and pauses (non-positive deltas).
  if (delta > 0 && delta < 2) pending += delta
  return now
}

/** Count one play when a track actually starts sounding (not when a failed track loads). */
function recordPlayingTrack() {
  const current = usePlayer.getState().current
  if (!current || current.id === lastRecordedId) return
  lastRecordedId = current.id
  useStats.getState().recordPlay(current)
}

/**
 * Local listening metrics. Time is accumulated from `timeupdate` deltas so that seeking,
 * buffering and background throttling can never inflate it, and it is flushed periodically
 * (plus on pause / end / background / page hide) to keep localStorage writes cheap.
 *
 * Both audio sources are sampled with the same rule: the `<audio>` element and the hidden
 * YouTube iframe fallback. A play is recorded only once playback really starts for the current
 * track id, so failed tracks and metadata edits never add extra plays.
 */
export function startStatsTracking() {
  // --- <audio> element -------------------------------------------------------------------------
  engine.on('timeupdate', () => {
    lastEngineTime = accumulate(engine.currentTime, lastEngineTime)
  })
  engine.on('seeked', () => { lastEngineTime = engine.currentTime })
  engine.on('loadedmetadata', () => { lastEngineTime = engine.currentTime })
  engine.on('pause', flush)
  engine.on('ended', flush)

  // --- hidden YouTube iframe fallback ----------------------------------------------------------
  youtubeAudio.on('timeupdate', () => {
    if (youtubeAudio.activeVideoId === null) return
    lastYoutubeTime = accumulate(youtubeAudio.currentTime, lastYoutubeTime)
  })
  youtubeAudio.on('playing', () => { lastYoutubeTime = youtubeAudio.currentTime })
  youtubeAudio.on('paused', flush)
  youtubeAudio.on('ended', flush)

  window.setInterval(flush, FLUSH_INTERVAL_MS)

  // A real playback start on either source records the current track once.
  engine.on('playing', recordPlayingTrack)
  youtubeAudio.on('playing', recordPlayingTrack)
  // A new track id clears the guard so the next real playback start counts as its own play. The
  // guard compares ids, so replacing the current object on a metadata edit does not add a play.
  usePlayer.subscribe((state, prev) => {
    if ((state.current?.id ?? null) !== (prev.current?.id ?? null)) lastRecordedId = null
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
  window.addEventListener('pagehide', flush)

  // Account switch: drop unflushed seconds and counters instead of writing the previous account's
  // listening time into the new account's stats.
  onScopeChange(() => {
    pending = 0
    lastEngineTime = 0
    lastYoutubeTime = 0
    lastRecordedId = null
  })
}
