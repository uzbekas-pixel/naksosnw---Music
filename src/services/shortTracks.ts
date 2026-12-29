import type { Track } from '@/data/types'

/** Tracks at or under this many seconds are 30-second snippets, not full songs. */
export const SHORT_TRACK_MAX_SECONDS = 35

/**
 * True for a 30-second short track: an explicitly marked short preview (`isShortPreview`) or any
 * track whose known duration is at most 35 seconds. Unknown durations (missing or 0) are not short.
 * Automatic picks (My Wave, similar tracks, recommendations, auto-queue) skip these. Only the
 * explicit Short Tracks mix or a direct user tap may play them.
 */
export function isShortTrack(track: Track | null | undefined): boolean {
  if (!track) return false
  if (track.isShortPreview === true) return true
  const duration = track.duration
  return (
    typeof duration === 'number' &&
    Number.isFinite(duration) &&
    duration > 0 &&
    duration <= SHORT_TRACK_MAX_SECONDS
  )
}
