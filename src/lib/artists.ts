import { cleanArtistName, isNonArtistName, normalizeArtist, splitArtistNames } from '@/services/trackMetadata'
import { isGeneratedCover } from '@/services/defaultCovers'
import type { Track } from '@/data/types'

interface ArtworkAlbum {
  artwork?: string
}


/** Collapse whitespace and normalise ampersand spacing in a display name. */
function tidyArtistName(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/＆/g, '&')
    .replace(/\s*&\s*/g, ' & ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Split a raw artist credit into individual names. \"Каспийский Груз feat. Гио Пика\" yields two
 * artists; \"Баста & Гуф\" yields Баста and Гуф; \"A x B\" and \"A и B\" also split. \"ANNA ASTI\"
 * stays one stage name (spaces never split). Known duo/group names such as "Simon & Garfunkel"
 * stay whole. Duplicates are dropped and the original casing is kept.
 */
export function parseArtists(raw: string): string[] {
  return splitArtistNames(raw)
    .map((name) => tidyArtistName(cleanArtistName(name)))
    .filter((name) => name && !isNonArtistName(name))
}

export { artistCreditMatches, artistsOverlap } from '@/services/trackMetadata'

/**
 * Stable lookup key for an artist name — shared by grouping, overrides and matching. It folds
 * case, diacritics and apostrophes, collapses whitespace, and makes ampersand spacing consistent
 * (\"ARTIK&ASTI\" and \"Artik & Asti\" share one key). It never splits on a space, so \"ANNA ASTI\"
 * is distinct from \"ANNA\" and \"ASTI\".
 */
export function artistKey(name: string): string {
  return tidyArtistName(normalizeArtist(name))
}

export interface RankedArtist {
  name: string
  plays: number
}

/**
 * Group a raw `artist name -> play count` map (listening stats) by canonical artist identity.
 * Spelling, casing, punctuation, script and transliteration variants collapse onto one entry
 * ("Usmonova" / "Usmanova" / "Усманова"), collaborations split into their credited artists,
 * fake/uploader/label strings are dropped, and the most frequent spelling becomes the display
 * name. Returns entries sorted by plays, then name.
 */
export function rankArtistPlays(artists: Record<string, number>): RankedArtist[] {
  const groups = new Map<string, { names: Map<string, number>; plays: number }>()
  for (const [raw, count] of Object.entries(artists)) {
    if (!Number.isFinite(count) || count <= 0) continue
    for (const name of parseArtists(raw)) {
      const key = artistKey(name)
      if (!key) continue
      let group = groups.get(key)
      if (!group) {
        group = { names: new Map(), plays: 0 }
        groups.set(key, group)
      }
      group.plays += count
      group.names.set(name, (group.names.get(name) ?? 0) + 1)
    }
  }
  return [...groups.values()]
    .map((group) => {
      let best = ''
      let bestCount = -1
      for (const [name, uses] of group.names) {
        if (uses > bestCount || (uses === bestCount && name.localeCompare(best) < 0)) {
          best = name
          bestCount = uses
        }
      }
      return { name: best, plays: group.plays }
    })
    .filter((entry) => Boolean(entry.name))
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name))
}

/** SPA route for an artist profile. */
export function artistHref(name: string): string {
  return `/artists/${encodeURIComponent(name)}`
}

/**
 * Cache-bust a shared artist portrait with its override's `updatedAt`, so a replaced image is
 * re-fetched instead of being served from the browser cache (or the service-worker `artwork`
 * cache, which keys by URL). Other query parameters and any hash are preserved, and an existing
 * `v` parameter is replaced so reusing the same image URL still loads the new version.
 */
export function withImageVersion(url: string | undefined, version: number | undefined): string | undefined {
  if (!url || !version) return url
  if (/^(data|blob):/i.test(url)) return url
  const hashIndex = url.indexOf('#')
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const queryIndex = base.indexOf('?')
  const path = queryIndex >= 0 ? base.slice(0, queryIndex) : base
  const params = new URLSearchParams(queryIndex >= 0 ? base.slice(queryIndex + 1) : '')
  params.set('v', String(version))
  return `${path}?${params.toString()}${hash}`
}

/** A stored artwork URL that can load as an image (never a built-in generated cover). */
export function usableArtistArtwork(value: string | undefined): string | undefined {
  if (!value) return undefined
  const url = value.trim()
  if (!url || isGeneratedCover(url)) return undefined
  if (url.startsWith('data:image/') || url.startsWith('https://') || url.startsWith('/')) return url
  return undefined
}

/** Per-library cache of artist key -> first usable track artwork, so avatars do not rescan. */
const artworkCache = new WeakMap<
  Track[],
  { albums: Record<string, ArtworkAlbum>; map: Map<string, string | undefined> }
>()

/**
 * The first real cover from an artist's loaded tracks (track artwork, else album artwork), used as
 * the fallback portrait when no manual override and no catalog portrait exists. Built-in generated
 * covers are skipped so the caller can show its own placeholder instead.
 */
export function findArtistArtwork(
  tracks: Track[],
  albumsById: Record<string, ArtworkAlbum>,
  key: string,
  name: string,
): string | undefined {
  let entry = artworkCache.get(tracks)
  if (!entry || entry.albums !== albumsById) {
    entry = { albums: albumsById, map: new Map() }
    artworkCache.set(tracks, entry)
  }
  const { map } = entry
  if (map.has(key)) return map.get(key)
  const ownKey = artistKey(name)
  let found: string | undefined
  for (const track of tracks) {
    const credited =
      artistKey(track.artist) === key ||
      artistKey(track.artist) === ownKey ||
      parseArtists(track.artist).some((a) => artistKey(a) === key || artistKey(a) === ownKey)
    if (!credited) continue
    const albumArt = track.albumId ? albumsById[track.albumId]?.artwork : undefined
    found = usableArtistArtwork(track.artwork) ?? usableArtistArtwork(albumArt)
    if (found) break
  }
  map.set(key, found)
  return found
}

/** Decode a `:name` route param; falls back to the raw value if it is not a valid escape. */
export function decodeArtistParam(param: string): string {
  try {
    return decodeURIComponent(param)
  } catch {
    return param
  }
}
