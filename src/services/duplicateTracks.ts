import { normalize } from '@/store/library'
import { readCachedLyrics } from '@/services/lyrics'
import type { Track } from '@/data/types'

/**
 * Duplicate-track detection for the Admin Panel cleanup tool.
 *
 * Tracks are grouped by a normalized `artist + title` key (case-insensitive, trimmed, extra
 * whitespace collapsed, diacritics/apostrophes folded through `normalize`). Within each group the
 * "keep" track is the richest one: it has real artwork, an album, a duration, cached lyrics and is
 * a playable library/online track, with the earliest position in the list as the tie-breaker.
 */

export interface DuplicateGroup {
  key: string
  displayArtist: string
  displayTitle: string
  keep: Track
  /** Tracks that will be removed (only tracks that cannot be removed are excluded). */
  remove: Track[]
  /** Tracks in the group that cannot be removed on this device (for example built-in catalog). */
  locked: Track[]
}

export type TrackSource = 'local' | 'online' | 'catalog'

function collapsed(value: string): string {
  return normalize(value).replace(/\s+/g, ' ').trim()
}

/** Normalized artist + title key used to group duplicates. */
export function duplicateKey(track: Pick<Track, 'artist' | 'title'>): string {
  return `${collapsed(track.artist)}\u0000${collapsed(track.title)}`
}

function richnessScore(track: Track): number {
  let score = 0
  const artwork = typeof track.artwork === 'string' ? track.artwork.trim() : ''
  if (artwork && !artwork.startsWith('data:image/svg')) score += 8
  if (track.albumId) score += 2
  if (typeof track.duration === 'number' && track.duration > 0) score += 2
  if (track.src) score += 1
  if (readCachedLyrics(track.id)) score += 4
  if (!track.online) score += 1 // imported audio files are the most durable copy
  return score
}

/**
 * Group tracks that share the same normalized artist + title. `removableIds` holds the ids the
 * caller can actually delete (device-local imported and online-saved tracks); duplicates outside
 * that set are listed as `locked` and never removed.
 */
export function findDuplicateGroups(tracks: Track[], removableIds: Set<string>): DuplicateGroup[] {
  const buckets = new Map<string, Track[]>()
  for (const track of tracks) {
    const key = duplicateKey(track)
    if (!collapsed(track.title)) continue
    const list = buckets.get(key)
    if (list) list.push(track)
    else buckets.set(key, [track])
  }

  const groups: DuplicateGroup[] = []
  for (const [key, list] of buckets) {
    if (list.length < 2) continue
    // Highest richness wins; earlier list position breaks ties.
    let keepIndex = 0
    let bestScore = richnessScore(list[0])
    for (let i = 1; i < list.length; i++) {
      const score = richnessScore(list[i])
      if (score > bestScore) {
        bestScore = score
        keepIndex = i
      }
    }
    const keep = list[keepIndex]
    const others = list.filter((_, index) => index !== keepIndex)
    const remove = others.filter((track) => removableIds.has(track.id))
    const locked = others.filter((track) => !removableIds.has(track.id))
    if (remove.length === 0) continue
    groups.push({
      key,
      displayArtist: keep.artist,
      displayTitle: keep.title,
      keep,
      remove,
      locked,
    })
  }
  groups.sort((a, b) => b.remove.length - a.remove.length || a.displayTitle.localeCompare(b.displayTitle))
  return groups
}
