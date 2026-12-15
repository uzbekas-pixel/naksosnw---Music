import { normalize } from '@/store/library'
import { isKnownAmpersandGroupName } from '@/services/trackMetadata'


/**
 * Separators between artists in a credit string: a comma, a semicolon, or a feature tag
 * (\"feat.\", \"feat\", \"featuring\", \"ft.\", \"ft\"). Case-insensitive, and surrounding whitespace is
 * swallowed. A space alone is never a separator, so stage names such as \"ANNA ASTI\" stay whole.
 * The `\\b` guards keep \"ft\" from matching inside a word (\"Soft\").
 */
const SEPARATORS = /\s*(?:[,;]|\b(?:feat(?:uring)?|ft)\b\.?)\s*/i

/** The collaboration ampersand, including full-width and HTML-entity spellings. */
const AMPERSAND_SEPARATOR = /\s*(?:&|＆|&amp;)\s*/i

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
 * artists; \"Баста & Гуф\" yields Баста and Гуф so both solo pages and charts merge cleanly.
 * \"ANNA ASTI\" stays one stage name (spaces never split). Known duo/group names such as
 * \"Simon & Garfunkel\" and \"ARTIK & ASTI\" stay whole despite the ampersand. Duplicates
 * (case/diacritic/punctuation-insensitive) are dropped and the original casing is kept.
 */
export function parseArtists(raw: string): string[] {
  const source = tidyArtistName(raw)
  if (!source) return []
  const seen = new Set<string>()
  const names: string[] = []

  const add = (value: string) => {
    const name = tidyArtistName(value)
    if (!name) return
    const key = artistKey(name)
    if (!key || seen.has(key)) return
    seen.add(key)
    names.push(name)
  }

  for (const part of source.split(SEPARATORS)) {
    const trimmed = tidyArtistName(part)
    if (!trimmed) continue
    if (isKnownAmpersandGroupName(trimmed)) {
      add(trimmed)
      continue
    }
    for (const segment of trimmed.split(AMPERSAND_SEPARATOR)) add(segment)
  }
  return names
}

/**
 * Stable lookup key for an artist name — shared by grouping, overrides and matching. It folds
 * case, diacritics and apostrophes, collapses whitespace, and makes ampersand spacing consistent
 * (\"ARTIK&ASTI\" and \"Artik & Asti\" share one key). It never splits on a space, so \"ANNA ASTI\"
 * is distinct from \"ANNA\" and \"ASTI\".
 */
export function artistKey(name: string): string {
  return tidyArtistName(normalize(name))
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
