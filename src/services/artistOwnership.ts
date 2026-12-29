import type { Track } from '@/data/types'
import {
  artistCreditMatches,
  normalizeArtist,
  splitArtistNames,
  trackIdentityKey,
} from '@/services/trackMetadata'
import { detectLanguage, type TrackLanguage } from '@/services/trackLanguage'

export interface ArtistContext {
  name: string
  artistIds: Set<string>
  languages: Set<TrackLanguage>
  collaborators: Set<string>
}

/**
 * Build identity context for an artist from tracks known to belong to them (library, saved tracks,
 * history). Provider/artist IDs are exact when present; language and collaborators give context for
 * name-only rows so a same-name namesake artist can be told apart.
 */
export function buildArtistContext(
  name: string,
  knownTracks: readonly Track[],
  explicitArtistId?: string,
): ArtistContext {
  const artistIds = new Set<string>()
  const languages = new Set<TrackLanguage>()
  const collaborators = new Set<string>()
  const targetKey = normalizeArtist(name)
  if (explicitArtistId) artistIds.add(explicitArtistId)
  for (const track of knownTracks) {
    if (!track || !artistCreditMatches(track.artist, name)) continue
    if (track.artistId) artistIds.add(track.artistId)
    const lang = detectLanguage(track)
    if (lang !== 'other') languages.add(lang)
    for (const part of splitArtistNames(track.artist)) {
      const key = normalizeArtist(part)
      if (key && key !== targetKey) collaborators.add(key)
    }
  }
  return { name, artistIds, languages, collaborators }
}

/** Whether one candidate track really belongs to the target artist (not a namesake). */
export function trackBelongsToArtist(track: Track, ctx: ArtistContext): boolean {
  if (!track || !artistCreditMatches(track.artist, ctx.name)) return false
  // Exact provider artist ID: same ID confirms, a different ID proves the namesake.
  if (track.artistId && ctx.artistIds.size > 0) {
    return ctx.artistIds.has(track.artistId)
  }
  // Name-only row: verify against known context.
  const candidateArtists = splitArtistNames(track.artist).map(normalizeArtist).filter(Boolean)
  for (const name of candidateArtists) {
    if (ctx.collaborators.has(name)) return true
  }
  if (ctx.languages.size > 0) {
    const lang = detectLanguage(track)
    if (lang !== 'other' && !ctx.languages.has(lang)) return false
  }
  return true
}

/**
 * Filter and dedupe a candidate discography (local or online) for the opened artist. Results keep
 * their order, are checked for ownership, and are deduped by id and canonical song identity.
 */
export function filterArtistDiscography(
  name: string,
  candidates: readonly Track[],
  knownTracks: readonly Track[],
  explicitArtistId?: string,
): Track[] {
  const ctx = buildArtistContext(name, knownTracks, explicitArtistId)
  const seenIds = new Set<string>()
  const seenSongs = new Set<string>()
  const out: Track[] = []
  for (const track of candidates) {
    if (!trackBelongsToArtist(track, ctx)) continue
    const song = trackIdentityKey(track.artist, track.title)
    if (seenIds.has(track.id) || seenSongs.has(song)) continue
    seenIds.add(track.id)
    seenSongs.add(song)
    out.push(track)
  }
  return out
}
