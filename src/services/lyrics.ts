/**
 * LRCLIB client (https://lrclib.net) — free, no API key. A lookup runs once per track and the
 * result is cached in localStorage, so repeat plays and offline sessions render instantly.
 */

import { cleanName } from '@/services/audioMeta'

export interface LyricLine {
  /** Start time in seconds. */
  time: number
  text: string
}

export interface Lyrics {
  /** Timed lines parsed from `syncedLyrics`; empty when only plain lyrics exist. */
  synced: LyricLine[]
  /** Untimed lines from `plainLyrics`. */
  plain: string[]
}

export interface LyricsQuery {
  trackName: string
  artistName: string
  /** Seconds, used by LRCLIB to disambiguate covers and remixes. 0 = unknown. */
  duration: number
}

const API = 'https://lrclib.net/api'
const TIMEOUT_MS = 8000

interface LrclibRecord {
  plainLyrics?: string | null
  syncedLyrics?: string | null
}

// --- LRC parsing --------------------------------------------------------------------------------

const TIME_TAG = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g

/** Parse `[mm:ss.xx]` timestamps into a time-sorted list; a line with several tags repeats. */
export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of lrc.split(/\r?\n/)) {
    const text = raw.replace(/\[[^\]]*\]/g, '').trim()
    TIME_TAG.lastIndex = 0 // the regex is module-level, so rewind it before every line
    let match: RegExpExecArray | null
    while ((match = TIME_TAG.exec(raw)) !== null) {
      const minutes = Number(match[1])
      const seconds = Number(match[2].replace(':', '.'))
      if (Number.isFinite(minutes) && Number.isFinite(seconds)) lines.push({ time: minutes * 60 + seconds, text })
    }
  }
  return lines.sort((a, b) => a.time - b.time)
}

// --- localStorage cache -------------------------------------------------------------------------

const CACHE_KEY = 'monolith:lyrics'
const CACHE_LIMIT = 150

interface CachedLyrics {
  at: number
  lyrics: Lyrics
}

type LyricsCache = Record<string, CachedLyrics>

let cache: LyricsCache | null = null

/** Lazily read (and memoise) the cache, so a panel mount never re-parses the whole blob. */
function cacheMap(): LyricsCache {
  if (cache) return cache
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    cache = raw ? (JSON.parse(raw) as LyricsCache) : {}
  } catch {
    cache = {} // disabled storage / corrupt JSON: behave as an empty cache
  }
  return cache
}

export function readCachedLyrics(trackId: string): Lyrics | undefined {
  return cacheMap()[trackId]?.lyrics
}

export function writeCachedLyrics(trackId: string, lyrics: Lyrics): void {
  const map = cacheMap()
  map[trackId] = { at: Date.now(), lyrics }
  // Keep the cache bounded: drop the least recently written entries when it overflows.
  const keys = Object.keys(map)
  if (keys.length > CACHE_LIMIT) {
    keys.sort((a, b) => map[a].at - map[b].at)
    for (const key of keys.slice(0, keys.length - CACHE_LIMIT)) delete map[key]
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(map))
  } catch {
    // Out of quota — start over rather than letting lyrics writes break the app's own storage.
    cache = {}
    try {
      localStorage.removeItem(CACHE_KEY)
    } catch {
      /* nothing else we can do */
    }
  }
}

// --- network ------------------------------------------------------------------------------------

/** GET returning `null` for "no such entry" (400/404) and throwing on real failures. */
async function request<T>(url: string): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (res.status === 400 || res.status === 404) return null
    if (!res.ok) throw new Error(`LRCLIB responded ${res.status}`)
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

function exactUrl(trackName: string, artistName: string, duration: number): string {
  const params = new URLSearchParams({ artist_name: artistName, track_name: trackName })
  if (duration > 0) params.set('duration', String(Math.round(duration)))
  return `${API}/get?${params}`
}

async function search(trackName: string, artistName: string): Promise<LrclibRecord | null> {
  const params = new URLSearchParams({ q: artistName ? `${artistName} ${trackName}` : trackName })
  const list = await request<LrclibRecord[]>(`${API}/search?${params}`)
  if (!Array.isArray(list) || list.length === 0) return null
  // A hit that actually carries timed lyrics beats one with only plain text.
  return list.find((r) => r.syncedLyrics) ?? list.find((r) => r.plainLyrics) ?? null
}

/** Look a track up on LRCLIB; `null` means the database has nothing for it. */
export async function fetchLyrics(query: LyricsQuery): Promise<Lyrics | null> {
  const trackName = cleanName(query.trackName)
  const artistName = cleanName(query.artistName)
  if (!trackName) return null

  const exact = artistName ? await request<LrclibRecord>(exactUrl(trackName, artistName, query.duration)) : null
  const record = exact ?? (await search(trackName, artistName))
  if (!record) return null

  const synced = record.syncedLyrics ? parseLrc(record.syncedLyrics) : []
  const plain = record.plainLyrics
    ? record.plainLyrics.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
    : []
  if (synced.length === 0 && plain.length === 0) return null
  return { synced, plain }
}
