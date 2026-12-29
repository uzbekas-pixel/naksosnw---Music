import type { Track } from '@/data/types'
import { isGeneratedCover } from '@/services/defaultCovers'
import {
  artistCreditMatches,
  cleanTrackMetadata,
  normalizeArtist,
  normalizeCoreTitle,
  splitArtistNames,
  trackIdentityKey,
} from '@/services/trackMetadata'

/** A stored artwork URL that can load as a real image (never a built-in generated cover). */
export function usableArtwork(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined
  const url = value.trim()
  if (!url || isGeneratedCover(url)) return undefined
  return url
}

function primaryArtist(value: string): string {
  const names = splitArtistNames(value)
  return names[0] ?? value
}

function artworkOf(track: Track, albumsById: Record<string, { artwork?: string } | undefined>): string | undefined {
  return (
    usableArtwork(track.artwork) ??
    (track.albumId ? usableArtwork(albumsById[track.albumId]?.artwork) : undefined)
  )
}

function isSameSong(a: Track, b: Track): boolean {
  const aClean = cleanTrackMetadata(a.title, a.artist)
  const bClean = cleanTrackMetadata(b.title, b.artist)
  const aCore = normalizeCoreTitle(aClean.title)
  const bCore = normalizeCoreTitle(bClean.title)
  return Boolean(aCore) && aCore === bCore
}

/** 2 = same id / full credit, 1 = full credit match, 0 = primary artist overlap (e.g. "Konsta" vs "Konsta & Timur Alixonov"). */
function artworkMatchScore(track: Track, candidate: Track): number {
  if (candidate.id === track.id) return 2
  if (trackIdentityKey(candidate.artist, candidate.title) === trackIdentityKey(track.artist, track.title)) {
    return 2
  }
  if (!isSameSong(track, candidate)) return -1
  const aClean = cleanTrackMetadata(track.title, track.artist)
  const bClean = cleanTrackMetadata(candidate.title, candidate.artist)
  if (normalizeArtist(aClean.artist) === normalizeArtist(bClean.artist)) return 1
  const aPrimary = normalizeArtist(primaryArtist(aClean.artist))
  const bPrimary = normalizeArtist(primaryArtist(bClean.artist))
  const primaryMatch =
    (aPrimary && bPrimary && aPrimary === bPrimary) ||
    artistCreditMatches(bClean.artist, primaryArtist(aClean.artist)) ||
    artistCreditMatches(aClean.artist, primaryArtist(bClean.artist))
  return primaryMatch ? 0 : -1
}

/**
 * Find a real cover for a track that has none (or only a generated one) from a known pool
 * (library, saved online tracks, history). Matches on normalized title + artist, allowing a
 * primary-artist match so "Konsta" finds the cover of "Konsta & Timur Alixonov".
 */
export function findFallbackArtwork(
  track: Track,
  pool: readonly Track[],
  albumsById: Record<string, { artwork?: string } | undefined>,
): string | undefined {
  if (usableArtwork(track.artwork)) return track.artwork
  let bestScore = -1
  let bestArt: string | undefined
  for (const candidate of pool) {
    if (!candidate || candidate.id === track.id) continue
    const score = artworkMatchScore(track, candidate)
    if (score < 0 || score <= bestScore) continue
    const art = artworkOf(candidate, albumsById)
    if (!art) continue
    bestScore = score
    bestArt = art
    if (score === 2) break
  }
  return bestArt ?? artworkOf(track, albumsById)
}

/** Keep an existing real cover; never replace it with a missing or generated one. */
export function preferArtwork(primary: string | undefined, fallback: string | undefined): string | undefined {
  return usableArtwork(primary) ?? fallback ?? primary
}
