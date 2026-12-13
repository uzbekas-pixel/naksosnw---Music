import type { Track } from '@/data/types'

/**
 * The subset of a playlist's track ids that actually resolve to a track in the current library.
 *
 * A playlist stores ids, but a single device need not hold every referenced track: a file imported
 * on another device lives only in that device's IndexedDB, and a non-portable online track is never
 * restored from the cloud. The detail view already renders only the resolvable tracks, so a count
 * must be derived the same way — otherwise a playlist can advertise "1 track" and then render an
 * empty list. Filtering here (rather than pruning the stored ids) is deliberate: pruning on one
 * device would sync the loss back to the device that still owns the track.
 */
export function presentTrackIds(trackIds: string[], tracksById: Record<string, Track>): string[] {
  return trackIds.filter((id) => tracksById[id] !== undefined)
}
