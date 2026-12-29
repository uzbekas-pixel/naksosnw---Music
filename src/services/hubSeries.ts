/**
 * Multi-part series detection and grouping for the Hub.
 *
 * A search for a show ("Fiksiki", a cartoon, an audiobook, a podcast) returns its episodes as
 * separate rows. This module parses the episode / part marker out of each title (English, Uzbek
 * and Russian wording), derives the show name, and folds all matching parts into one series card
 * in episode order, keeping the real episode artwork untouched.
 */

import type { Track } from '@/data/types'
import { cleanArtistName } from '@/services/trackMetadata'
import { usableArtwork } from '@/services/trackArtwork'

/** The three hub media kinds. */
export type HubKind = 'podcasts' | 'audiobooks' | 'cartoons'

export interface HubItem {
  track: Track
  kind: HubKind
}

export interface HubPart {
  track: Track
  kind: HubKind
  /** Parsed episode / part number; null when the title carries none. */
  episodeNumber: number | null
  /** Clean display title for the part. */
  label: string
}

export interface HubSeries {
  id: string
  title: string
  kind: HubKind
  /** Real artwork taken from the series' own parts (never a synthetic replacement when real exists). */
  artwork?: string
  parts: HubPart[]
  totalDuration: number
  hasDuration: boolean
}

export type HubCard =
  | { type: 'single'; id: string; item: HubItem }
  | { type: 'series'; id: string; series: HubSeries }

export interface EpisodeInfo {
  series: string
  episode: number | null
  episodeTitle?: string
}

/** Unicode-aware word edges: `\b` only knows ASCII, so Cyrillic keywords need lookarounds. */
const START = '(?<![\\p{L}\\p{N}])'
const END = '(?![\\p{L}\\p{N}])'

/** Episode / part keywords in English, Uzbek and Russian. */
const KEYWORDS =
  'episode|ep\\.?|эпизод|выпуск|серия|серии|часть|part|qism(?:i)?|bo[\'‘’ʻ`]?lim|bob|chapter|глава|бөлүм|болим'

const KEY_THEN_NUM = new RegExp(`${START}(?:${KEYWORDS})${END}\\s*[№#\\-–—:.]?\\s*(\\d{1,4})`, 'iu')
const NUM_THEN_KEY = new RegExp(
  `(^|[\\s\\-–—_:.(])(\\d{1,4})\\s*[-–—]?\\s*(?:${KEYWORDS})${END}`,
  'iu',
)
const HASH_NUM = /(?:№|#)\s*(\d{1,4})\b/u
/** A trailing plain episode number ("Fiksiki 12"), never a four-digit year. */
const TRAILING_NUM = /^(.*\p{L}.*?)[\s\-–—_.:]+(\d{1,3})\.?$/u
const BRACKETS = /\([^()]*\)|\[[^[\]]*\]|【[^】]*】|（[^）]*）/g
const SEPARATOR = /\s+[-–—|]\s+|:\s+/

/** Channel names that never identify a series. */
const GENERIC_CHANNELS = new Set(['youtube', 'unknown', 'unknown artist', 'various artists', 'topic'])

function tidy(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/^[\s\-–—_:|,.]+/, '').replace(/[\s\-–—_:|,.]+$/, '').trim()
}

function stripBrackets(value: string): string {
  return tidy(value.replace(BRACKETS, ' '))
}

function channelSeries(channel?: string): string {
  const name = stripBrackets(cleanArtistName(channel ?? ''))
  if (!name || GENERIC_CHANNELS.has(name.toLowerCase())) return ''
  return name.slice(0, 80)
}

/**
 * Parse the show name and episode number from a raw upload title. Returns null when the title
 * carries no episode / part marker at all.
 */
export function parseEpisodeInfo(rawTitle: string, channel?: string): EpisodeInfo | null {
  const raw = (rawTitle ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return null

  let prefix = ''
  let suffix = ''
  let episode: number | null = null

  const keyThenNum = KEY_THEN_NUM.exec(raw)
  const numThenKey = keyThenNum ? null : NUM_THEN_KEY.exec(raw)
  const hashNum = keyThenNum || numThenKey ? null : HASH_NUM.exec(raw)
  const trailing = keyThenNum || numThenKey || hashNum ? null : TRAILING_NUM.exec(raw)

  if (keyThenNum) {
    episode = Number(keyThenNum[1])
    prefix = raw.slice(0, keyThenNum.index)
    suffix = raw.slice(keyThenNum.index + keyThenNum[0].length)
  } else if (numThenKey) {
    episode = Number(numThenKey[2])
    const leading = numThenKey[1]?.length ?? 0
    prefix = raw.slice(0, numThenKey.index + leading)
    suffix = raw.slice(numThenKey.index + numThenKey[0].length)
  } else if (hashNum) {
    episode = Number(hashNum[1])
    prefix = raw.slice(0, hashNum.index)
    suffix = raw.slice(hashNum.index + hashNum[0].length)
  } else if (trailing) {
    episode = Number(trailing[2])
    prefix = trailing[1] ?? ''
    suffix = ''
  }

  if (episode === null || !Number.isFinite(episode) || episode <= 0) return null

  const trimmedPrefix = stripBrackets(prefix)
  // "Show - Episode title" before the marker: the show name is the left-hand side.
  let seriesRaw = trimmedPrefix
  let tailTitle = ''
  const sep = SEPARATOR.exec(trimmedPrefix)
  if (sep && sep.index > 0) {
    const left = tidy(trimmedPrefix.slice(0, sep.index))
    const right = tidy(trimmedPrefix.slice(sep.index + sep[0].length))
    if (left.length >= 2) {
      seriesRaw = left
      tailTitle = right
    }
  }

  let series = stripBrackets(seriesRaw)
  if (series.length < 2) series = channelSeries(channel)
  if (series.length < 2) return null

  const suffixTitle = stripBrackets(suffix)
  const episodeTitle = tailTitle || suffixTitle || undefined
  return { series: series.slice(0, 80), episode, episodeTitle }
}

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h', ә: 'a', ө: 'o', ү: 'u', ң: 'n',
}

function translit(value: string): string {
  let out = ''
  for (const ch of value.toLowerCase()) out += CYRILLIC[ch] ?? ch
  return out
}

/** Stable comparison key that folds case, punctuation and Cyrillic/Latin spelling. */
export function seriesKey(value: string): string {
  return translit(value.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

interface DraftPart {
  item: HubItem
  info: EpisodeInfo
  order: number
}

interface Draft {
  key: string
  firstOrder: number
  parts: DraftPart[]
}

function infoFor(item: HubItem): EpisodeInfo | null {
  const track = item.track
  if (typeof track.series === 'string' && seriesKey(track.series)) {
    return {
      series: track.series,
      episode: typeof track.episode === 'number' && track.episode > 0 ? track.episode : null,
      episodeTitle: track.episodeTitle,
    }
  }
  return parseEpisodeInfo(track.title, track.artist)
}

function partLabel(track: Track, seriesTitle: string): string {
  const label = (track.episodeTitle?.trim() || track.title || '').trim()
  if (!label) return ''
  const labelKey = seriesKey(label)
  const seriesName = seriesKey(seriesTitle)
  if (seriesName && labelKey === seriesName) return ''
  if (seriesName && labelKey.startsWith(`${seriesName} `)) {
    const stripped = label.replace(/^[^]*?\s+[-–—:|]\s+/u, '').trim()
    if (stripped && seriesKey(stripped) !== seriesName) return stripped
  }
  return label
}

/**
 * Group matching hub items into unified series cards. Items that share a show name (parsed from
 * the raw title, or already attached by the provider mapping) become one series card ordered by
 * episode number; unrelated items stay single cards. Cards keep the first-seen order of the list.
 */
export function groupHubCards(items: HubItem[]): HubCard[] {
  const drafts = new Map<string, Draft>()
  const unmarked: Array<{ item: HubItem; order: number }> = []
  const draftOfTrack = new Map<string, string>()

  items.forEach((item, order) => {
    const info = infoFor(item)
    const key = info ? seriesKey(info.series) : ''
    if (!info || !key) {
      unmarked.push({ item, order })
      return
    }
    let draft = drafts.get(key)
    if (!draft) {
      draft = { key, firstOrder: order, parts: [] }
      drafts.set(key, draft)
    }
    draft.parts.push({ item, info, order })
    draftOfTrack.set(item.track.id, key)
  })

  // Attach numberless items that clearly belong to a known series: their own title starts with
  // the series name, or their channel/artist is the series itself.
  for (const entry of unmarked) {
    const { item } = entry
    const titleKey = seriesKey(item.track.title)
    const artistKey = seriesKey(item.track.artist)
    let matchKey = ''
    for (const [key, draft] of drafts) {
      if (key.length < 3) continue
      const seriesParts = draft.parts.length
      // Only series that already have a numbered part can absorb related uploads.
      const hasNumbered = draft.parts.some((part) => part.info.episode !== null)
      if (!hasNumbered && seriesParts < 2) continue
      if (titleKey === key || titleKey.startsWith(`${key} `) || artistKey === key) {
        if (key.length > matchKey.length) matchKey = key
      }
    }
    if (!matchKey) continue
    const draft = drafts.get(matchKey)
    if (!draft) continue
    const info: EpisodeInfo = { series: draft.parts[0]?.info.series ?? item.track.artist, episode: null }
    draft.parts.push({ item, info, order: entry.order })
    draftOfTrack.set(item.track.id, matchKey)
  }

  /** Ordered, deduplicated parts of one draft. */
  const buildParts = (draft: Draft): DraftPart[] => {
    const sorted = [...draft.parts].sort((a, b) => {
      const ea = a.info.episode
      const eb = b.info.episode
      if (ea !== null && eb !== null && ea !== eb) return ea - eb
      if (ea !== null && eb === null) return -1
      if (ea === null && eb !== null) return 1
      return a.order - b.order
    })
    const seenEpisodes = new Set<number>()
    const seenTracks = new Set<string>()
    const kept: DraftPart[] = []
    for (const part of sorted) {
      if (seenTracks.has(part.item.track.id)) continue
      const ep = part.info.episode
      if (ep !== null) {
        if (seenEpisodes.has(ep)) continue
        seenEpisodes.add(ep)
      }
      seenTracks.add(part.item.track.id)
      kept.push(part)
    }
    return kept
  }

  /** Series drafts that end up with at least two parts. */
  const seriesDrafts = new Map<string, { draft: Draft; parts: DraftPart[] }>()
  for (const [key, draft] of drafts) {
    const parts = buildParts(draft)
    if (parts.length >= 2) seriesDrafts.set(key, { draft, parts })
  }

  const cards: HubCard[] = []
  const emitted = new Set<string>()
  for (let order = 0; order < items.length; order += 1) {
    const item = items[order]
    const key = draftOfTrack.get(item.track.id)
    if (key) {
      const seriesEntry = seriesDrafts.get(key)
      if (seriesEntry && !emitted.has(key)) {
        emitted.add(key)
        const parts = seriesEntry.parts
        const kindCounts = new Map<HubKind, number>()
        for (const part of parts) kindCounts.set(part.item.kind, (kindCounts.get(part.item.kind) ?? 0) + 1)
        let kind: HubKind = parts[0]?.item.kind ?? 'podcasts'
        let bestCount = 0
        for (const [candidate, count] of kindCounts) {
          if (count > bestCount) {
            bestCount = count
            kind = candidate
          }
        }
        const title = parts[0]?.info.series.trim() || item.track.artist
        let artwork: string | undefined
        for (const part of parts) {
          const art = usableArtwork(part.item.track.artwork)
          if (art) {
            artwork = art
            break
          }
        }
        if (!artwork) artwork = parts[0]?.item.track.artwork
        let totalDuration = 0
        let hasDuration = false
        for (const part of parts) {
          const duration = part.item.track.duration
          if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
            totalDuration += duration
            hasDuration = true
          }
        }
        const series: HubSeries = {
          id: `series:${key}`,
          title,
          kind,
          artwork,
          totalDuration,
          hasDuration,
          parts: parts.map((part) => ({
            track: part.item.track,
            kind: part.item.kind,
            episodeNumber: part.info.episode,
            label: partLabel(part.item.track, title),
          })),
        }
        cards.push({ type: 'series', id: series.id, series })
      }
      continue
    }
    cards.push({ type: 'single', id: `single:${item.track.id}`, item })
  }
  return cards
}
