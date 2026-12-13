import { normalize } from '@/store/library'

/**
 * Separators between artists in a credit string: a comma, an ampersand, or a feature tag
 * ("feat.", "feat", "ft.", "ft"). Case-insensitive, and the surrounding whitespace is swallowed.
 * The `\b` guards keep "ft" from matching inside a word ("Soft").
 */
const SEPARATORS = /\s*(?:,|&|\b(?:feat|ft)\b\.?)\s*/i

/**
 * Split a raw artist credit into individual names. "Каспийский Груз feat. Гио Пика" yields the two
 * artists; "A, B & C" yields three. Duplicates (case/diacritic-insensitive) are dropped and the
 * original casing is kept for display.
 */
export function parseArtists(raw: string): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const part of raw.split(SEPARATORS)) {
    const name = part.trim()
    if (!name) continue
    const key = artistKey(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    names.push(name)
  }
  return names
}

/** Stable lookup key for an artist name — shared by grouping and matching. */
export function artistKey(name: string): string {
  return normalize(name)
}

/** SPA route for an artist profile. */
export function artistHref(name: string): string {
  return `/artists/${encodeURIComponent(name)}`
}

/**
 * Cache-bust a shared artist portrait with its override's `updatedAt`, so a replaced image is
 * re-fetched instead of being served from the browser cache (or the service-worker `artwork`
 * cache, which keys by URL). Any query string is preserved and a URL that already carries a `v`
 * parameter is left untouched; `undefined` passes straight through.
 */
export function withImageVersion(url: string | undefined, version: number | undefined): string | undefined {
  if (!url || !version) return url
  if (/[?&]v=/.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}v=${version}`
}

/** Decode a `:name` route param; falls back to the raw value if it is not a valid escape. */
export function decodeArtistParam(param: string): string {
  try {
    return decodeURIComponent(param)
  } catch {
    return param
  }
}
