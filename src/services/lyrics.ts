/**
 * LRCLIB client (https://lrclib.net) — free, no API key. A lookup runs once per track and the
 * result is cached in localStorage, so repeat plays and offline sessions render instantly.
 */

import { cleanTrackMetadata } from '@/services/trackMetadata'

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
  trackName?: string
  artistName?: string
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

/** `[mm:ss.xx]` (or `[mm:ss]`) tag — used to tell pre-timed LRC apart from raw lyrics. */
const HAS_TIME_TAG = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/

/** True when the text already carries timestamps, i.e. it is LRC rather than raw lyrics. */
export function hasTimeTags(text: string): boolean {
  return HAS_TIME_TAG.test(text)
}

/** Intro lead-in, outro tail, and the weight a blank line (an instrumental break) carries. */
const INTRO_LEAD = 2.5
const OUTRO_TAIL = 3
const BREAK_WEIGHT = 2.5

/** Per-line weight: more words and characters take proportionally longer to sing. */
function lineWeight(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return BREAK_WEIGHT // a blank line is a musical breather, not a lyric
  const words = trimmed.split(/\s+/).filter(Boolean).length
  const chars = trimmed.replace(/\s+/g, '').length
  return Math.max(1, words + chars / 6)
}

/** Case/whitespace-insensitive line key; the empty string marks a blank (break) line. */
function normLineKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Give every repeat of a stanza — a chorus sung several times — the *same* internal pacing as its
 * first appearance. The weight pass times each stanza on its own, so an identical chorus would
 * otherwise drift line by line between repeats; blank lines separate stanzas, and only exact
 * repeats (identical normalised lines, in order) are aligned.
 */
function alignRepeatedStanzas(lines: string[], times: number[]): void {
  const stanzas: number[][] = []
  let run: number[] = []
  lines.forEach((line, index) => {
    if (normLineKey(line)) run.push(index)
    else if (run.length) {
      stanzas.push(run)
      run = []
    }
  })
  if (run.length) stanzas.push(run)

  const firstSeen = new Map<string, number[]>()
  for (const stanza of stanzas) {
    const signature = stanza.map((index) => normLineKey(lines[index])).join('\n')
    const first = firstSeen.get(signature)
    if (!first) {
      firstSeen.set(signature, stanza)
      continue
    }
    const shift = times[stanza[0]] - times[first[0]]
    stanza.forEach((index, k) => {
      times[index] = times[first[k]] + shift
    })
  }
}

/**
 * Spread lines across the track's `duration`, weighted by their length, with a short intro lead-in
 * and outro tail so the pacing feels natural. Blank lines are kept and weighted heavier as breaks,
 * and a repeated stanza reuses its first appearance's inner spacing (see `alignRepeatedStanzas`).
 * The result is forced monotonic and clamped inside the track, so line lookups stay ordered. A
 * non-positive duration falls back to roughly 4s per line.
 */
export function autoTimeLines(lines: string[], duration: number): LyricLine[] {
  if (lines.length === 0) return []
  const weights = lines.map(lineWeight)
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1
  const span = duration > 0 ? duration : lines.length * 4
  const start = Math.min(INTRO_LEAD, span * 0.05)
  const usable = Math.max(lines.length, span - start - OUTRO_TAIL)

  const times: number[] = []
  let cursor = start
  for (let i = 0; i < lines.length; i++) {
    times.push(cursor)
    cursor += (weights[i] / total) * usable
  }

  alignRepeatedStanzas(lines, times)

  for (let i = 0; i < times.length; i++) {
    const floor = i > 0 ? times[i - 1] + 0.05 : 0
    times[i] = Math.min(Math.max(times[i], floor), span)
  }
  return lines.map((text, index) => ({ time: Math.round(times[index] * 100) / 100, text }))
}

/**
 * Build lyrics from pasted text: pre-timed LRC keeps its own timing, raw text is auto-timed from
 * `duration` (weighted by line length and stanza structure). Interior blank lines are preserved so
 * they time as instrumental breaks and render as the pulsing dots between stanzas; only the outer
 * edges are trimmed. Returns the same `Lyrics` shape the panel already renders, so the generated
 * `synced` rows highlight and scroll immediately.
 */
export function buildLyricsFromText(raw: string, duration: number): Lyrics {
  const text = raw.trim()
  if (!text) return { synced: [], plain: [] }
  if (hasTimeTags(text)) {
    const synced = parseLrc(text)
    return { synced, plain: synced.map((line) => line.text).filter((line) => line.length > 0) }
  }
  const lines = text.split(/\r?\n/).map((line) => line.trim())
  while (lines.length > 0 && !lines[0]) lines.shift()
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop()
  return { synced: autoTimeLines(lines, duration), plain: lines.filter((line) => line.length > 0) }
}

/** The length of a Deezer / iTunes preview, in seconds. */
export const PREVIEW_SECONDS = 30

/** Where a 30-second preview starts when no chorus can be located: 30% into the full song. */
const PREVIEW_FALLBACK_RATIO = 0.3

/**
 * Start time (seconds) of the first stanza that also recurs later in the track — the hook / chorus.
 * Stanzas are runs of non-empty lines separated by a blank line; only exact (normalised) repeats
 * count, so an ordinary verse is never mistaken for the chorus. `null` when nothing repeats (a
 * through-composed track), so the caller falls back to a fraction of the duration.
 */
function firstChorusStart(synced: LyricLine[]): number | null {
  const stanzas: { start: number; signature: string }[] = []
  let signature: string[] = []
  let start = 0
  const flush = () => {
    if (signature.length > 0) stanzas.push({ start, signature: signature.join('\n') })
    signature = []
  }
  for (const line of synced) {
    const key = normLineKey(line.text)
    if (key) {
      if (signature.length === 0) start = line.time
      signature.push(key)
    } else {
      flush() // a blank line closes the stanza
    }
  }
  flush()

  const counts = new Map<string, number>()
  for (const stanza of stanzas) counts.set(stanza.signature, (counts.get(stanza.signature) ?? 0) + 1)
  for (const stanza of stanzas) {
    if ((counts.get(stanza.signature) ?? 0) > 1) return stanza.start
  }
  return null
}

/**
 * Where a 30-second preview most likely starts inside the full song, so the full song's timestamped
 * lyrics can be matched to the clip — a Deezer / iTunes preview opens on the hook / chorus, not 0:00.
 *
 * The first stanza that recurs later (the chorus) is the hook, so its first appearance becomes the
 * offset; with no recurring stanza it falls back to ~30% of the full duration. The result is clamped
 * to `[0, duration - 30]`, so the whole clip stays inside the song, and is 0 when the duration is
 * unknown or too short to hold a preview (leaving the lyrics on the raw timeline).
 */
export function previewOffsetSeconds(synced: LyricLine[], duration: number): number {
  const maxOffset = duration - PREVIEW_SECONDS
  if (!Number.isFinite(duration) || maxOffset <= 0) return 0
  const offset = firstChorusStart(synced) ?? duration * PREVIEW_FALLBACK_RATIO
  return Math.min(Math.max(offset, 0), maxOffset)
}

/** How far (seconds) a line may be pulled to reach a nearby energy onset during calibration. */
const ONSET_WINDOW = 1.6

/**
 * Nudge each line's start time toward the nearest detected vocal onset — a rise in the track's
 * loudness envelope — within `ONSET_WINDOW`. `envelope` holds a 0..1 energy sample every
 * `duration / envelope.length` seconds (see `audio/scan.ts`); `null`/empty leaves the times
 * untouched, so a device without an analyser simply keeps the structural estimate. A line only
 * snaps to an onset that precedes it (or a hair past it), and the result stays monotonic.
 */
export function refineWithEnvelope(
  lines: LyricLine[],
  duration: number,
  envelope: number[] | null,
): LyricLine[] {
  if (!envelope || envelope.length < 3 || duration <= 0) return lines
  const step = duration / envelope.length
  const floor = Math.max(...envelope) * 0.22 // ignore noise-level rises
  const onsets: number[] = []
  for (let i = 0; i < envelope.length; i++) {
    const rising = envelope[i] - (envelope[i - 1] ?? envelope[i]) > 0.06
    if (rising && envelope[i] >= floor) onsets.push((i + 0.5) * step)
  }
  if (onsets.length === 0) return lines

  let previous = -Infinity
  return lines.map((line) => {
    if (!line.text.trim()) {
      previous = line.time // instrumental break: keep its slot, just track ordering
      return line
    }
    let best = line.time
    let bestDistance = Infinity
    for (const onset of onsets) {
      if (onset > line.time + 0.35) continue // an onset well past the line is a different phrase
      const distance = line.time - onset
      if (distance < bestDistance) {
        bestDistance = distance
        best = onset
      }
    }
    const time = Math.max(bestDistance <= ONSET_WINDOW ? best : line.time, previous + 0.05)
    previous = time
    return { time: Math.round(time * 100) / 100, text: line.text }
  })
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

/** Drop the cached lyrics for one track id (admin moderation), so the track is looked up afresh. */
export function deleteCachedLyrics(trackId: string): void {
  const map = cacheMap()
  if (!(trackId in map)) return
  delete map[trackId]
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(map))
  } catch {
    // Disabled storage / quota — the in-memory cache is already cleared for this session.
  }
}

// --- user submissions ---------------------------------------------------------------------------

const SUBMISSIONS_KEY = 'monolith:lyrics-submissions'

/** A submitted lyric set is usable right away but flagged for later moderation. */
export type LyricsStatus = 'pending' | 'verified'

export interface LyricsSubmission {
  status: LyricsStatus
  /** Epoch ms of the submission. */
  at: number
  lyrics: Lyrics
}

type SubmissionMap = Record<string, LyricsSubmission>

let submissions: SubmissionMap | null = null

function submissionMap(): SubmissionMap {
  if (submissions) return submissions
  try {
    const raw = localStorage.getItem(SUBMISSIONS_KEY)
    submissions = raw ? (JSON.parse(raw) as SubmissionMap) : {}
  } catch {
    submissions = {} // disabled storage / corrupt JSON: behave as empty
  }
  return submissions
}

/** Diacritic/case/apostrophe-insensitive and whitespace-collapsed — a stable, id-independent key. */
function normalizeLyricsKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ʻʼ'’‘`´]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Normalised track key ("title::artist") so the same song resolves across different track ids. */
export function lyricsKey(trackName: string, artistName: string): string {
  return `${normalizeLyricsKey(trackName)}::${normalizeLyricsKey(artistName)}`
}

export function readSubmittedLyrics(trackName: string, artistName: string): LyricsSubmission | undefined {
  return submissionMap()[lyricsKey(trackName, artistName)]
}

/** Persist a user-submitted lyric set (flagged `pending`) so it can be reused and moderated later. */
export function submitLyrics(trackName: string, artistName: string, lyrics: Lyrics): LyricsSubmission {
  const entry: LyricsSubmission = { status: 'pending', at: Date.now(), lyrics }
  const map = submissionMap()
  map[lyricsKey(trackName, artistName)] = entry
  try {
    localStorage.setItem(SUBMISSIONS_KEY, JSON.stringify(map))
  } catch {
    // Storage full/unavailable: keep the in-memory copy so the session still benefits.
  }
  return entry
}

/**
 * Remove the stored submission for a normalised track key (admin moderation). Returns whether an
 * entry existed, so the caller can report a meaningful result.
 */
export function deleteSubmittedLyrics(trackName: string, artistName: string): boolean {
  const map = submissionMap()
  const key = lyricsKey(trackName, artistName)
  if (!(key in map)) return false
  delete map[key]
  try {
    localStorage.setItem(SUBMISSIONS_KEY, JSON.stringify(map))
  } catch {
    // Storage unavailable: the in-memory map is already updated for this session.
  }
  return true
}

// --- query normalisation ------------------------------------------------------------------------

/**
 * Bracketed release/edit noise that never helps a lyrics lookup: "(Official Video)", "[HD]",
 * "(Sped Up)", "(Remix)", "(Live)", "(из сериала …)", and the translation / concert / genre re-upload
 * tags ("(Prevod Na Srpskom)", "(жанр музыки ШАНСОН)", "(Концерт в Праге)"). Applied to the text
 * *inside* a bracket only, so meaningful parentheticals (a song whose real title has one) survive.
 */
const BRACKETED_NOISE =
  /(official|lyric|video|audio|visuali[sz]er|\bmv\b|\bhd\b|\bhq\b|\b4k\b|\b8k\b|explicit|clean|sped up|slowed|reverb|nightcore|remix|acoustic|\blive\b|performance|\bprod\b|remaster|из сериала|из фильма|саундтрек|сериал|караоке|prevod|prijevod|preved|перевод|перевед|translat|traducc|subtitl|субтитр|srpskom|srpski|bosanski|hrvatski|\bbhs\b|жанр|шансон|концерт|concert|verzija)/i

/** Any "(…)" or "[…]" group; each is tested against `BRACKETED_NOISE` and dropped when it matches. */
const BRACKET_GROUP = /\([^()]*\)|\[[^[\]]*\]/g

/** Trailing credit on a title: "feat. X" / "ft. X" / "featuring X". */
const FEAT_TAIL = /\s*(?:\bfeat(?:uring)?\b|\bft\b)\.?\s.*$/i

/** Collaboration junctions used to isolate the primary artist from a combined credit. */
const COLLAB_SPLIT = /\s*(?:\bfeat(?:uring)?\b|\bft\b|\bwith\b|&|\/|,|\sx\s)\s*/gi

/** Collapse runs of whitespace and strip stray leading/trailing punctuation. */
function tidyForQuery(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—_.,:;!?'"`|()[\]{}]+/, '')
    .replace(/[\s\-–—_.,:;!?'"`|()[\]{}]+$/, '')
    .trim()
}

/**
 * Normalise a title or artist *for the LRCLIB query only* — the metadata shown in the UI is never
 * touched. Drops bracketed release noise and a trailing "feat." credit, collapses whitespace and
 * trims stray punctuation. Falls back to the original trimmed string when cleaning would empty it,
 * so a lookup never runs on an empty query.
 */
export function cleanForLyricsQuery(raw: string): string {
  const original = tidyForQuery(raw)
  if (!original) return ''
  const cleaned = tidyForQuery(
    raw.replace(BRACKET_GROUP, (token) => (BRACKETED_NOISE.test(token) ? ' ' : token)).replace(FEAT_TAIL, ' '),
  )
  return cleaned || original
}

/**
 * The first artist in a combined credit ("A feat. B", "A & B", "A, B", "A / B" → "A"), cleaned for
 * the query. Used as a fallback when the full artist string finds nothing.
 */
export function primaryArtist(raw: string): string {
  const first = raw.split(COLLAB_SPLIT)[0]?.trim()
  return cleanForLyricsQuery(first || raw)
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

/** True when a record carries any usable lyric text; narrows away `null`. */
function hasLyrics(record: LrclibRecord | null): record is LrclibRecord {
  return Boolean(record && (record.syncedLyrics?.trim() || record.plainLyrics?.trim()))
}

/** Turn a raw record into parsed lyrics, or `null` when it carried nothing displayable. */
function toLyrics(record: LrclibRecord): Lyrics | null {
  const synced = record.syncedLyrics ? parseLrc(record.syncedLyrics) : []
  const plain = record.plainLyrics
    ? record.plainLyrics.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
    : []
  if (synced.length === 0 && plain.length === 0) return null
  return { synced, plain }
}

/** Exact `/get` first, then a free-text `/search`; `null` when neither yields a usable record. */
async function lookup(trackName: string, artistName: string, duration: number): Promise<LrclibRecord | null> {
  const exact = artistName ? await request<LrclibRecord>(exactUrl(trackName, artistName, duration)) : null
  if (hasLyrics(exact)) return exact
  const found = await search(trackName, artistName)
  return hasLyrics(found) ? found : null
}

/** Look a track up on LRCLIB; `null` means the database has nothing for it. */
export async function fetchLyrics(query: LyricsQuery): Promise<Lyrics | null> {
  // Run the display metadata through the shared sanitiser first, so the lookup matches on the clean
  // song title / artist rather than a provider's "(Official Video) [4K]"-noisy string.
  const clean = cleanTrackMetadata(query.trackName, query.artistName)
  const cleanedTitle = cleanForLyricsQuery(clean.title)
  if (!cleanedTitle) return null

  // Progressively looser queries, so a heavily-tagged or multi-artist track still resolves:
  // cleaned full artist → primary (first) artist → the original raw values. Identical combos collapse.
  const attempts: { title: string; artist: string }[] = []
  const addAttempt = (title: string, artist: string) => {
    if (!title) return
    if (attempts.some((a) => a.title === title && a.artist === artist)) return
    attempts.push({ title, artist })
  }
  addAttempt(cleanedTitle, cleanForLyricsQuery(clean.artist))
  addAttempt(cleanedTitle, primaryArtist(clean.artist))
  addAttempt(query.trackName.trim(), query.artistName.trim())

  for (const { title, artist } of attempts) {
    const record = await lookup(title, artist, query.duration)
    const lyrics = record ? toLyrics(record) : null
    if (lyrics) return lyrics
  }
  return null
}

// --- search by lyrics snippet -------------------------------------------------------------------

/** A song matched by a lyric phrase, plus the line the phrase was found in. */
export interface LyricHit {
  trackName: string
  artistName: string
  /** The lyric line containing every query word, shown as the "why it matched" preview. */
  snippet: string
}

/**
 * Find the first lyric line that contains every word of `query` (diacritics, apostrophes and case
 * ignored). Works for both timed (`synced`) and plain lyrics, so a pasted phrase resolves no matter
 * how the lyrics were stored. `null` means the phrase is not present.
 */
export function findLyricSnippet(lyrics: Lyrics, query: string): string | null {
  const words = normalizeLyricsKey(query).split(' ').filter(Boolean)
  if (words.length === 0) return null
  const lines = [...lyrics.synced.map((line) => line.text), ...lyrics.plain]
  for (const line of lines) {
    const hay = normalizeLyricsKey(line)
    if (words.every((word) => hay.includes(word))) return line.trim()
  }
  return null
}

/**
 * Search LRCLIB's free-text endpoint for songs whose lyrics contain `query`, returning each song's
 * name/artist with the matching line. Best-effort: any network or parse failure yields `[]`, so lyric
 * search can never break the search bar. Only records that genuinely carry the phrase are returned,
 * which filters out hits that merely matched the title or artist.
 */
export async function searchLyricsOnline(query: string, limit = 8): Promise<LyricHit[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const params = new URLSearchParams({ q: trimmed })
  let list: LrclibRecord[] | null
  try {
    list = await request<LrclibRecord[]>(`${API}/search?${params}`)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const hits: LyricHit[] = []
  for (const record of list) {
    if (!record.trackName || !record.artistName) continue
    const lyrics = toLyrics(record)
    const snippet = lyrics ? findLyricSnippet(lyrics, trimmed) : null
    if (!snippet) continue
    hits.push({ trackName: record.trackName, artistName: record.artistName, snippet })
    if (hits.length >= limit) break
  }
  return hits
}
