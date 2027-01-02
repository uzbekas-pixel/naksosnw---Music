import type { Track } from '@/data/types'
import {
  artistCreditMatches,
  hasDerivativeEdit,
  normalizeArtist,
  splitArtistNames,
  trackIdentityKey,
  variantNoise,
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
 * Intrinsic quality of one candidate row, used only to pick the best copy inside a duplicate
 * group: official / canonical sources and clean studio metadata score higher; derivative edits
 * (remix, cover, slowed, karaoke…) and noisy re-upload tags score lower.
 */
function rowQuality(track: Track): number {
  let score = 0
  if (/^(?:dz|it|au)-/.test(track.id)) score += 30
  if (track.local) score += 15
  if (/\bofficial\s+(?:audio|music\s+audio)\b/i.test(`${track.title} ${track.artist}`)) score += 25
  if (track.duration && track.duration >= 90 && track.duration <= 480) score += 20
  if (hasDerivativeEdit(track.title)) score -= 100
  score -= Math.min(240, variantNoise(track.title, track.artist))
  return score
}

/** True for a low-quality variant (derivative edit or noisy upload) that should sort after clean rows. */
function isLowQualityVariant(track: Track): boolean {
  return hasDerivativeEdit(track.title) || variantNoise(track.title, track.artist) >= 15
}

/**
 * Filter and dedupe a candidate discography (local or online) for the opened artist. Every row is
 * checked for strict ownership. Duplicates are grouped by version-aware identity (normalized artist
 * + core title, with derivative markers kept distinct) and the cleanest / most official copy wins.
 * Genuine / official rows are ordered ahead of derivative or noisy variants, while provider order is
 * preserved inside each group.
 */
export function filterArtistDiscography(
  name: string,
  candidates: readonly Track[],
  knownTracks: readonly Track[],
  explicitArtistId?: string,
): Track[] {
  const ctx = buildArtistContext(name, knownTracks, explicitArtistId)
  const seenIds = new Set<string>()
  const groupIndex = new Map<string, number>()
  const out: Track[] = []
  for (const track of candidates) {
    if (!track || !trackBelongsToArtist(track, ctx)) continue
    if (seenIds.has(track.id)) continue
    seenIds.add(track.id)
    // Version-aware key: "Song (Remix)" and "Song" stay distinct songs; noisy uploads of the
    // same recording still share a key and collapse onto the best copy.
    const song = trackIdentityKey(track.artist, track.title, true)
    const existing = groupIndex.get(song)
    if (existing !== undefined) {
      const kept = out[existing]
      if (rowQuality(track) > rowQuality(kept)) out[existing] = track
      continue
    }
    groupIndex.set(song, out.length)
    out.push(track)
  }
  // Stable partition: official / clean rows keep their provider order first; derivative or noisy
  // variants are deprioritized below them instead of disappearing.
  return [...out.filter((track) => !isLowQualityVariant(track)), ...out.filter(isLowQualityVariant)]
}
