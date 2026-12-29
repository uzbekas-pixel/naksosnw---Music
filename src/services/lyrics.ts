/**
 * LRCLIB client (https://lrclib.net) — free, no API key. A lookup runs once per track and the
 * result is cached in localStorage, so repeat plays and offline sessions render instantly.
 */

import { readScopedRaw, scopedKey, writeScopedRaw } from '@/lib/accountScope'
import { recordMonitorEvent } from '@/services/monitoring'
import { cleanTrackMetadata, cleanTrackTitle, isKnownAmpersandGroupName } from '@/services/trackMetadata'

export interface LyricWord {
  /** Absolute start time of the word in seconds. */
  time: number
  /** Word text, including any trailing spacing needed to rebuild the line. */
  text: string
  /** Optional explicit end time when a provider supplies timed word spans. */
  end?: number
}

export interface LyricLine {
  /** Start time in seconds. */
  time: number
  text: string
  /** Optional word-level timings from enhanced LRC (`<mm:ss.xx>` tags). */
  words?: LyricWord[]
}

export interface Lyrics {
  /** Timed lines parsed from `syncedLyrics`; empty when only plain lyrics exist. */
  synced: LyricLine[]
  /** Untimed lines from `plainLyrics`. */
  plain: string[]
  /** The matched official lyric record's duration in seconds, when the provider supplied it. */
  providerDuration?: number
  /**
   * True when a synced record was rejected because its official duration did not fit the playing
   * audio (a music video, clip, live edit …), so `synced` is empty and `plain` is shown instead.
   */
  durationMismatch?: boolean
  /** Provider duration minus actual audio duration, in seconds, when the match is only approximate. */
  durationDelta?: number
}

export interface LyricsQuery {
  trackName: string
  artistName: string
  /** Full song duration in seconds, used by LRCLIB to disambiguate versions. 0 = unknown. */
  duration: number
  /** True for the dedicated 30-second preview mix; full-length timestamps are validated before use. */
  isShortPreview?: boolean
}

const API = 'https://lrclib.net/api'
const TIMEOUT_MS = 8000

interface LrclibRecord {
  trackName?: string
  artistName?: string
  albumName?: string
  duration?: number
  plainLyrics?: string | null
  syncedLyrics?: string | null
  /** Set by the picker when only a duration-mismatched synced record existed (plain fallback). */
  durationMismatch?: boolean
}

// --- LRC parsing --------------------------------------------------------------------------------

const TIME_TAG = /\[(\d{1,3}):(\d{1,2}(?:[.:,]\d{1,3})?)\]/g
const WORD_TAG_SOURCE = '<\\s*(\\d{1,3}):(\\d{1,2}(?:[.:,]\\d{1,3})?)\\s*>'
const WORD_TAG_STRIP = new RegExp(WORD_TAG_SOURCE, 'g')

/**
 * Seconds part of an LRC timestamp. Accepts `ss`, `ss.d`, `ss.dd`, `ss.ddd` (and `,` or `:` as the
 * decimal mark). One fraction digit means tenths (`02.3` = 2.3 s), two mean centiseconds
 * (`02.34` = 2.34 s) and three mean milliseconds (`02.345` = 2.345 s); `Number` reads all three
 * correctly once the decimal mark is normalised to a dot.
 */
function parseSeconds(secondsText: string): number {
  const value = Number(secondsText.replace(/[.,:]/, '.'))
  return Number.isFinite(value) ? value : Number.NaN
}

function timeFromParts(minutesText: string, secondsText: string): number {
  const minutes = Number(minutesText)
  const seconds = parseSeconds(secondsText)
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return Number.NaN
  return minutes * 60 + seconds
}

/** Parse enhanced-LRC `<mm:ss.xx>` word tags. Returns `undefined` for a plain line. */
function parseWordTags(content: string): LyricWord[] | undefined {
  const parsed = content.trim()
  if (!parsed.includes('<')) return undefined
  const tag = new RegExp(WORD_TAG_SOURCE, 'g')
  const matches = [...parsed.matchAll(tag)]
  if (matches.length === 0) return undefined
  const words: LyricWord[] = []
  const prefix = parsed.slice(0, matches[0].index ?? 0)
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i]
    const minutes = Number(match[1])
    const seconds = parseSeconds(match[2])
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) continue
    const start = (match.index ?? 0) + match[0].length
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? parsed.length) : parsed.length
    let text = parsed.slice(start, end)
    if (i === 0 && prefix) text = prefix + text
    if (text) words.push({ time: timeFromParts(match[1], match[2]), text })
  }
  return words.length > 0 ? words : undefined
}

/**
 * Parse `[mm:ss.xx]` timestamps into a deterministic, time-sorted list; a line with several tags
 * repeats at each tag. Fraction digits follow `parseSeconds` (tenths, centiseconds, milliseconds).
 * Identical duplicate tags (same time and same text) collapse to one line, out-of-order lines are
 * sorted by time with the original line order as tie-break, and untimed empty lines stay as timed
 * breaks at their own timestamp.
 */
export function parseLrc(lrc: string): LyricLine[] {
  const parsed: { line: LyricLine; order: number }[] = []
  let order = 0
  for (const raw of lrc.split(/\r?\n/)) {
    const content = raw.replace(/\[[^\]]*\]/g, '')
    const text = content.replace(WORD_TAG_STRIP, '').trim()
    const words = parseWordTags(content)
    TIME_TAG.lastIndex = 0 // the regex is module-level, so rewind it before every line
    let match: RegExpExecArray | null
    while ((match = TIME_TAG.exec(raw)) !== null) {
      const time = timeFromParts(match[1], match[2])
      if (!Number.isFinite(time)) continue
      const line: LyricLine = { time: Math.round(time * 1000) / 1000, text }
      if (words) line.words = words
      parsed.push({ line, order: order++ })
    }
  }
  // Deterministic: by time, then by original line order for equal timestamps.
  parsed.sort((a, b) => a.line.time - b.line.time || a.order - b.order)
  const lines: LyricLine[] = []
  for (const { line } of parsed) {
    const prev = lines[lines.length - 1]
    // A line tagged twice at the same moment with the same text is one lyric, not a repeat.
    if (prev && prev.time === line.time && normLineKey(prev.text) === normLineKey(line.text)) continue
    lines.push(line)
  }
  return lines
}

/** `[mm:ss.xx]` (or `[mm:ss]`) tag — used to tell pre-timed LRC apart from raw lyrics. */
const HAS_TIME_TAG = /\[\d{1,3}:\d{1,2}(?:[.:,]\d{1,3})?\]/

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

// --- vocal-aware word pacing --------------------------------------------------------------------

/** One vocal-weight unit, in seconds, at a natural singing pace. */
const WORD_UNIT_SECONDS = 0.32
/** Keep very short words (`a`, `I`, `to`) snappy, while still giving them a visible start. */
const MIN_WORD_SECONDS = 0.14
const MIN_LINE_SECONDS = 0.6
/** Cap an estimated line so a long instrumental gap never makes words crawl through silence. */
const MAX_LINE_VOCAL_SECONDS = 12
/** Punctuation pauses stay subtle: at most this share of a line's active vocal weight. */
const MAX_PAUSE_SHARE = 0.22

/** The word's text without surrounding quotes/brackets, still keeping its trailing punctuation. */
function wordCore(text: string): string {
  return text
    .replace(/^[\s"'“”«»„‘’(]+/u, '')
    .replace(/[\s"'“”«»„‘’)\]]+$/u, '')
}

/** Letters/numbers only, lowercased and without combining accents, for syllable estimation. */
function wordLetters(text: string): string {
  return wordCore(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

/**
 * Approximate syllable count across Latin and Cyrillic lyrics: one syllable per vowel group, with
 * a common silent-final-e correction for English words ("love" → 1, not 2). Zero for punctuation
 * or symbols with no letters.
 */
export function estimateSyllables(text: string): number {
  const letters = wordLetters(text)
  if (!letters) return 0
  const groups = letters.match(/[aeiouyаеиоуыэюяўіїє]+/g)
  let syllables = groups?.length ?? 0
  if (syllables === 0) syllables = 1
  if (syllables > 1 && /[a-z]$/.test(letters) && /e$/.test(letters) && !/[aeiouy]{2}e$/.test(letters)) syllables -= 1
  return Math.max(1, syllables)
}

/**
 * Relative time weight for one sung word. Syllables carry the vocal pacing, character length adds a
 * smaller articulation cost, and the character term is capped so a very long word cannot starve
 * the short words around it. Short words keep a small floor so `a` / `I` / `to` stay snappy.
 */
export function vocalWordWeight(text: string): number {
  const letters = wordLetters(text)
  if (!letters) return 0.3
  const syllables = Math.min(6, Math.max(1, estimateSyllables(text)))
  const chars = Math.min(letters.length, 10)
  return Math.max(0.75, syllables * 1.05 + chars * 0.09)
}

/** Extra pause weight after a phrase ending, so commas and full stops breathe naturally. */
function pauseUnitsAfter(text: string): number {
  const core = wordCore(text)
  if (!core) return 0
  if (/(?:\.{3,}|…)$/u.test(core)) return 1.15
  if (/[.!?]$/u.test(core)) return 0.9
  if (/[;:—–]$/u.test(core)) return 0.7
  if (/,$/u.test(core)) return 0.5
  return 0
}

/** Estimated natural singing duration for a line, including subtle punctuation breaths. */
export function estimateLineVocalDuration(tokens: readonly { text: string }[] | string): number {
  const list = typeof tokens === 'string' ? [{ text: tokens }] : tokens
  if (list.length === 0) return MIN_LINE_SECONDS
  let totalWeight = 0
  let totalPause = 0
  for (let i = 0; i < list.length; i++) {
    totalWeight += vocalWordWeight(list[i].text)
    if (i < list.length - 1) totalPause += pauseUnitsAfter(list[i].text)
  }
  const pauseCap = Math.max(totalWeight, 1) * MAX_PAUSE_SHARE
  const pause = Math.min(totalPause, pauseCap)
  return Math.min(MAX_LINE_VOCAL_SECONDS, Math.max(MIN_LINE_SECONDS, (totalWeight + pause) * WORD_UNIT_SECONDS))
}

export interface SweepWordInput {
  text: string
  time?: number
  end?: number
}

export interface WordSweepWindow {
  start: number
  end: number
}

/**
 * Build per-word start/end windows for the karaoke sweep.
 *
 * - Real word timestamps (`<mm:ss.xx>`) are authoritative for starts. Each word ends at the next
 *   timed word, but never stretches past its own estimated vocal length, so a long silence between
 *   words does not make the previous word crawl. A word that finishes early stays at 100% until the
 *   next word's own start, which stays at 0% until then.
 * - Line-level lyrics use vocal weight (syllable count + capped character length), subtle
 *   punctuation pauses, and a capped line duration so the phrase finishes naturally instead of
 *   crawling across a long gap before the next line.
 */
export function buildWordSweepWindows(
  tokens: readonly SweepWordInput[],
  lineStart: number,
  lineEnd: number,
): WordSweepWindow[] {
  if (tokens.length === 0) return []
  const safeEnd = Math.max(lineStart, lineEnd)
  const hasTimed = tokens.some((token) => typeof token.time === 'number' && Number.isFinite(token.time))

  if (hasTimed) {
    const windows: WordSweepWindow[] = []
    let previousEnd = lineStart
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      const timed = typeof token.time === 'number' && Number.isFinite(token.time)
      const start = timed ? Math.max(token.time as number, lineStart) : previousEnd
      let next: number | undefined
      for (let j = i + 1; j < tokens.length; j++) {
        const candidate = tokens[j].time
        if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > start) {
          next = candidate
          break
        }
      }
      const estimate = Math.max(MIN_WORD_SECONDS, vocalWordWeight(token.text) * WORD_UNIT_SECONDS)
      const explicitEnd = typeof token.end === 'number' && Number.isFinite(token.end) && token.end > start ? token.end : undefined
      let end = explicitEnd !== undefined ? explicitEnd : start + estimate
      if (next !== undefined) end = Math.min(end, next)
      if (safeEnd > start) end = Math.min(end, safeEnd)
      if (end < start + 0.04) end = start + 0.04
      windows.push({ start, end })
      previousEnd = end
    }
    return windows
  }

  const weights = tokens.map((token) => vocalWordWeight(token.text))
  const rawPauses = tokens.map((token, i) => (i === tokens.length - 1 ? 0 : pauseUnitsAfter(token.text)))
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || 1
  const rawPause = rawPauses.reduce((sum, pause) => sum + pause, 0)
  const pauseCap = totalWeight * MAX_PAUSE_SHARE
  const pauseScale = rawPause > pauseCap && rawPause > 0 ? pauseCap / rawPause : 1
  const pauses = rawPauses.map((pause) => pause * pauseScale)
  const pauseTotal = pauses.reduce((sum, pause) => sum + pause, 0)
  const estimated = Math.min(
    MAX_LINE_VOCAL_SECONDS,
    Math.max(MIN_LINE_SECONDS, (totalWeight + pauseTotal) * WORD_UNIT_SECONDS),
  )
  const available = Math.max(0, safeEnd - lineStart)
  const duration = Math.max(0.05, Math.min(available > 0 ? available : 0.05, Math.max(0.05, estimated)))
  const units = totalWeight + pauses.reduce((sum, pause) => sum + pause, 0) || 1
  const horizon = safeEnd > lineStart ? safeEnd : lineStart + duration
  let cursor = lineStart
  return tokens.map((_, i) => {
    const start = cursor
    const end = Math.min(horizon, start + duration * (weights[i] / units))
    cursor = end + duration * (pauses[i] / units)
    return { start, end: Math.max(start, end) }
  })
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

/** Latest timestamp in a synced lyric set, including enhanced word timings. */
function maxTimedSecond(synced: LyricLine[]): number {
  let last = 0
  for (const line of synced) {
    if (Number.isFinite(line.time)) last = Math.max(last, line.time)
    for (const word of line.words ?? []) {
      if (Number.isFinite(word.time)) last = Math.max(last, word.time)
    }
  }
  return last
}

/**
 * Whether provider timestamps plausibly belong to a track of `duration` seconds. Small overruns are
 * tolerated as a slight offset drift; clear mismatches (a full-length LRC on a 30s preview, or a
 * short edit on a long track) are rejected so stale timestamps are never applied blindly.
 */
export function timingFitsDuration(synced: LyricLine[], duration: number, strict = false): boolean {
  if (!Number.isFinite(duration) || duration <= 0 || synced.length === 0) return true
  const last = maxTimedSecond(synced)
  if (last <= 0) return true
  const tolerance = strict ? Math.max(2, duration * 0.03) : Math.max(5, duration * 0.08)
  if (last > duration + tolerance) return false
  if (duration >= 120 && last < duration * 0.25) return false
  return true
}

/** Clamp word timings inside their line and keep them monotonic. */
function normalizeWords(words: LyricWord[] | undefined, lineStart: number, nextLineStart?: number): LyricWord[] | undefined {
  if (!words || words.length === 0) return undefined
  const upper = nextLineStart !== undefined ? Math.max(lineStart, nextLineStart - 0.01) : undefined
  let previous = lineStart
  const out: LyricWord[] = []
  for (const word of words) {
    if (!Number.isFinite(word.time) || !word.text) continue
    let time = Math.max(word.time, lineStart, previous)
    if (upper !== undefined) time = Math.min(time, upper)
    time = Math.round(time * 1000) / 1000
    const nextWord: LyricWord = { time, text: word.text }
    if (typeof word.end === 'number' && Number.isFinite(word.end)) {
      const end = Math.min(Math.max(word.end, time), upper ?? Infinity)
      nextWord.end = Math.round(end * 1000) / 1000
    }
    out.push(nextWord)
    previous = time
  }
  return out.length > 0 ? out : undefined
}

/**
 * Normalise synced provider lyrics for the actual track duration:
 * - a synced record whose official duration is clearly different from the playing audio (a music
 *   video, clip, live edit …) is rejected as timed lyrics: the text is returned as plain lyrics
 *   with `durationMismatch` set, so no line is ever highlighted at the wrong moment;
 * - when the official duration only differs slightly, the synced timing is kept and
 *   `durationDelta` is reported so the UI can ask the user to fine-tune the offset;
 * - monotonic order is repaired deterministically and times are clamped inside [0, duration];
 * - enhanced-LRC word timestamps are clamped inside their line so word progress cannot leak.
 * Short previews keep their full-song timing because the renderer shifts them by `previewOffset`.
 */
export function normalizeLyricsTiming(
  lyrics: Lyrics,
  duration: number,
  options: { isShortPreview?: boolean } = {},
): Lyrics {
  const isShortPreview = options.isShortPreview === true
  if (lyrics.synced.length === 0) return lyrics
  const valid = lyrics.synced
    .map((line, order) => ({ line: { ...line, text: line.text ?? '' }, order }))
    .filter(({ line }) => Number.isFinite(line.time) && line.time >= 0)
    .sort((a, b) => a.line.time - b.line.time || a.order - b.order)
    .map(({ line }) => line)

  if (valid.length === 0) {
    const plain = lyrics.plain.length > 0 ? lyrics.plain : lyrics.synced.map((line) => line.text).filter((text) => text.trim().length > 0)
    return { ...lyrics, synced: [], plain }
  }

  const hasDuration = Number.isFinite(duration) && duration > 0
  const provider = lyrics.providerDuration
  const hasProvider = typeof provider === 'number' && Number.isFinite(provider) && provider > 0
  if (hasDuration && hasProvider && !isShortPreview && !syncedDurationFits(provider, duration)) {
    const timedText = valid.map((line) => line.text).filter((text) => text.trim().length > 0)
    const plain = lyrics.plain.length > 0 ? lyrics.plain : timedText
    return { ...lyrics, synced: [], plain, durationMismatch: true, durationDelta: undefined }
  }
  const durationDelta =
    hasDuration && hasProvider && !isShortPreview
      ? Math.round((provider - duration) * 10) / 10
      : undefined

  let previous = 0
  const normalized: LyricLine[] = []
  for (let i = 0; i < valid.length; i++) {
    const line = valid[i]
    let time = Math.max(0, line.time)
    if (hasDuration) time = Math.min(time, duration)
    if (i > 0) time = Math.max(time, previous)
    time = Math.round(time * 1000) / 1000
    previous = time
    normalized.push({ ...line, time })
  }

  const result = normalized.map((line, i) => {
    const next = normalized[i + 1]?.time
    const upper = next !== undefined ? next : hasDuration ? duration : undefined
    return { ...line, words: normalizeWords(line.words, line.time, upper) }
  })
  return { ...lyrics, synced: result, durationMismatch: false, durationDelta }
}

/**
 * Where a 30-second preview most likely starts inside the full song, so the full song's timestamped
 * lyrics can be matched to the clip — a Deezer / iTunes preview opens on the hook / chorus, not 0:00.
 *
 * The first stanza that recurs later (the chorus) is the hook, so its first appearance becomes the
 * offset; with no recurring stanza it falls back to ~30% of the full duration. Timestamps that do
 * not fit the song duration return 0 instead of being shifted blindly. The result is clamped to
 * `[0, duration - 30]`, and is 0 when the duration is unknown or too short to hold a preview.
 */
export function previewOffsetSeconds(synced: LyricLine[], duration: number): number {
  const maxOffset = duration - PREVIEW_SECONDS
  if (!Number.isFinite(duration) || maxOffset <= 0) return 0
  if (synced.length === 0) return Math.min(Math.max(duration * PREVIEW_FALLBACK_RATIO, 0), maxOffset)
  if (!timingFitsDuration(synced, duration)) return 0
  const offset = firstChorusStart(synced) ?? duration * PREVIEW_FALLBACK_RATIO
  return Math.min(Math.max(offset, 0), maxOffset)
}

/** How far (seconds) a line may be pulled to reach a nearby energy onset during calibration. */
const ONSET_WINDOW = 1.6
/** Maximum global drift calibration may correct in one pass. */
const MAX_CALIBRATION_DRIFT = 1.25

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

  // First estimate a bounded global drift from the median nearest-onset delta. This fixes a whole
  // lyric set shifted a little early/late, then the per-line pass only corrects local residuals.
  const deltas: number[] = []
  for (const line of lines) {
    if (!line.text.trim()) continue
    let bestDistance = Infinity
    let best = line.time
    for (const onset of onsets) {
      if (onset > line.time + 0.35) continue
      const distance = line.time - onset
      if (distance < bestDistance) {
        bestDistance = distance
        best = onset
      }
    }
    if (bestDistance <= ONSET_WINDOW) deltas.push(line.time - best)
  }
  deltas.sort((a, b) => a - b)
  const median = deltas.length >= 2 ? deltas[Math.floor(deltas.length / 2)] : 0
  const globalShift = -Math.max(-MAX_CALIBRATION_DRIFT, Math.min(MAX_CALIBRATION_DRIFT, median))

  let previous = -Infinity
  return lines.map((line) => {
    if (!line.text.trim()) {
      previous = line.time // instrumental break: keep its slot, just track ordering
      return line
    }
    const base = Math.max(0, line.time + globalShift)
    let best = base
    let bestDistance = Infinity
    for (const onset of onsets) {
      if (onset > base + 0.35) continue // an onset well past the line is a different phrase
      const distance = base - onset
      if (distance < bestDistance) {
        bestDistance = distance
        best = onset
      }
    }
    const time = Math.max(bestDistance <= ONSET_WINDOW ? best : base, previous + 0.05)
    previous = time
    const rounded = Math.round(time * 100) / 100
    const delta = rounded - line.time
    return {
      ...line,
      time: rounded,
      words:
        line.words && delta !== 0
          ? line.words.map((word) => ({ ...word, time: Math.round((word.time + delta) * 100) / 100 }))
          : line.words,
    }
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

// --- per-track user sync offset -----------------------------------------------------------------

/** localStorage base; `accountScope` appends `:guest` or `:<userId>` so offsets stay per account. */
const USER_OFFSET_BASE = 'monolith:lyrics-offset'
/** Keep the map bounded; the oldest tracks drop out first. */
const USER_OFFSET_LIMIT = 400
/** User offsets are bounded so a mistap can never hide the lyrics for the whole song. */
export const MAX_USER_OFFSET_SECONDS = 60

interface UserOffsetCache {
  scopeKey: string
  map: Record<string, number>
}

let userOffsetCache: UserOffsetCache | null = null

/** Finite, rounded to 0.1 s, clamped to ±60 s. Anything invalid becomes 0. */
export function clampUserOffset(value: number): number {
  if (!Number.isFinite(value)) return 0
  const clamped = Math.max(-MAX_USER_OFFSET_SECONDS, Math.min(MAX_USER_OFFSET_SECONDS, value))
  const rounded = Math.round(clamped * 10) / 10
  return Math.abs(rounded) < 0.05 ? 0 : rounded
}

function sanitizeOffsetMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const map: Record<string, number> = {}
  for (const [trackId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    const offset = clampUserOffset(value)
    if (offset !== 0) map[trackId] = offset
  }
  return map
}

/** Per-scope offset map; a storage failure falls back to the in-memory copy for this session. */
function userOffsetMap(): Record<string, number> {
  const scopeKey = scopedKey(USER_OFFSET_BASE)
  if (userOffsetCache?.scopeKey === scopeKey) return userOffsetCache.map
  let map: Record<string, number> = {}
  const raw = readScopedRaw(USER_OFFSET_BASE)
  if (raw) {
    try {
      map = sanitizeOffsetMap(JSON.parse(raw))
    } catch {
      map = {} // corrupt JSON: behave as no saved offsets
    }
  }
  userOffsetCache = { scopeKey, map }
  return map
}

/** Saved manual sync offset (seconds; positive delays the lyrics) for this track in this account. */
export function readTrackSyncOffset(trackId: string): number {
  const value = userOffsetMap()[trackId]
  return typeof value === 'number' ? clampUserOffset(value) : 0
}

/** Persist the manual sync offset for one track; 0 removes it. Never throws without storage. */
export function writeTrackSyncOffset(trackId: string, seconds: number): number {
  const value = clampUserOffset(seconds)
  const map = userOffsetMap()
  delete map[trackId]
  if (value !== 0) map[trackId] = value
  const keys = Object.keys(map)
  if (keys.length > USER_OFFSET_LIMIT) {
    for (const key of keys.slice(0, keys.length - USER_OFFSET_LIMIT)) delete map[key]
  }
  writeScopedRaw(USER_OFFSET_BASE, JSON.stringify(map))
  return value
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
  if (isKnownAmpersandGroupName(raw)) return cleanForLyricsQuery(raw)
  const first = raw.split(COLLAB_SPLIT)[0]?.trim()
  return cleanForLyricsQuery(first || raw)
}

// --- network ------------------------------------------------------------------------------------

/** GET returning `null` for "no such entry" (400/404) and throwing on real failures. */
async function request<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    // Route through the same-origin relay so LRCLIB is never a cross-origin browser request.
    const res = await fetch(`/api/proxy?url=${encodeURIComponent(url)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
    if (res.status === 400 || res.status === 404) return null
    if (!res.ok) throw new Error(`LRCLIB responded ${res.status}`)
    const data = (await res.json()) as (T & { proxyError?: unknown; status?: unknown }) | null
    if (data && typeof data === 'object' && data.proxyError === true) {
      const status = typeof data.status === 'number' ? data.status : 0
      if (status === 400 || status === 404) return null
      throw new Error(`LRCLIB unavailable (${status || 'network'})`)
    }
    return data as T | null
  } catch (err) {
    if (signal?.aborted) return null
    throw err
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

function exactUrl(trackName: string, artistName: string, duration: number): string {
  const params = new URLSearchParams({ artist_name: artistName, track_name: trackName })
  if (duration > 0) params.set('duration', String(Math.round(duration)))
  return `${API}/get?${params}`
}

function recordGap(record: LrclibRecord, duration: number): number {
  if (!duration || typeof record.duration !== 'number' || record.duration <= 0) return Number.POSITIVE_INFINITY
  return Math.abs(record.duration - duration)
}

/**
 * Tolerance for a synced record's duration against the playing audio: 1.5–4 s (2% of the track).
 * A music video or clip that is 15–40 s longer/shorter is rejected as timed lyrics instead of being
 * highlighted at the wrong moments.
 */
const SYNCED_DURATION_MIN_TOLERANCE = 1.5
const SYNCED_DURATION_MAX_TOLERANCE = 4
const SYNCED_DURATION_RATIO = 0.02

/** Case/punctuation/diacritic-insensitive key for strict title and artist comparison. */
function lyricCompareKey(value: string): string {
  return normalizeLyricsKey(cleanTrackTitle(cleanForLyricsQuery(value)))
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Primary artist key, so "A feat. B" and "A" compare equal. */
function lyricArtistKey(value: string): string {
  return lyricCompareKey(primaryArtist(value))
}

/** True only when the record names the same normalized title and artist as the track. */
function recordMatchesTrack(record: LrclibRecord, trackName: string, artistName: string): boolean {
  const recordTitle = lyricCompareKey(record.trackName ?? '')
  const wantTitle = lyricCompareKey(trackName)
  if (!recordTitle || !wantTitle || recordTitle !== wantTitle) return false
  const recordArtist = lyricArtistKey(record.artistName ?? '')
  const wantArtist = lyricArtistKey(artistName)
  if (!recordArtist || !wantArtist) return false
  // Exact canonical equality only: "AGA" must never accept lyrics recorded for "BAGA" or
  // "Magazine" just because one key contains the other as a substring.
  return recordArtist === wantArtist
}

/** Whether a synced record's duration fits the track within a sensible tolerance. */
function syncedDurationFits(recordDuration: number | undefined, trackDuration: number): boolean {
  if (!Number.isFinite(trackDuration) || trackDuration <= 0) return true
  if (typeof recordDuration !== 'number' || !Number.isFinite(recordDuration) || recordDuration <= 0) return false
  const tolerance = Math.min(
    SYNCED_DURATION_MAX_TOLERANCE,
    Math.max(SYNCED_DURATION_MIN_TOLERANCE, trackDuration * SYNCED_DURATION_RATIO),
  )
  return Math.abs(recordDuration - trackDuration) <= tolerance
}

/** LRC timestamps stripped away, leaving the plain lyric lines as a safe fallback. */
function plainFromLrc(lrc: string): string {
  return parseLrc(lrc)
    .map((line) => line.text.trim())
    .filter(Boolean)
    .join('\n')
}

/** True when a record looks like a music video / clip edit rather than the studio audio version. */
function isClipRecord(record: LrclibRecord): boolean {
  const label = `${record.trackName ?? ''} ${record.albumName ?? ''}`
  return /(official\s*(music\s*)?video|music\s*video|\bvideo\b|\bclip\b|visuali[sz]er|lyric\s*video|\bmv\b|live|concert|karaoke)/i.test(label)
}

/**
 * Pick the record for a track, strictly: normalized title and artist must match, and a synced
 * record's duration must fit the track's duration within tolerance. Closest duration wins; a
 * studio/audio record is preferred over a clip/video record on a tie. When only a
 * mismatched-duration synced record exists, its timestamps are dropped and its plain lines are
 * returned instead, flagged with `durationMismatch` so the UI can explain the fallback.
 */
function pickBestRecord(
  records: Array<LrclibRecord | null | undefined>,
  trackName: string,
  artistName: string,
  duration: number,
): LrclibRecord | null {
  const matched = records
    .filter((record): record is LrclibRecord => hasLyrics(record ?? null))
    .filter((record) => recordMatchesTrack(record, trackName, artistName))
  if (matched.length === 0) return null
  const byGap = (a: LrclibRecord, b: LrclibRecord) =>
    recordGap(a, duration) - recordGap(b, duration) || Number(isClipRecord(a)) - Number(isClipRecord(b))
  const syncedCandidates = matched.filter((record) => Boolean(record.syncedLyrics?.trim()))
  const synced = syncedCandidates.filter((record) => syncedDurationFits(record.duration, duration)).sort(byGap)
  if (synced.length > 0) return synced[0]
  const hadMismatch = syncedCandidates.length > 0
  const plain = matched.filter((record) => Boolean(record.plainLyrics?.trim())).sort(byGap)
  if (plain.length > 0) return { ...plain[0], syncedLyrics: null, durationMismatch: hadMismatch || undefined }
  const mismatched = syncedCandidates.sort(byGap)[0]
  if (mismatched?.syncedLyrics) {
    const text = plainFromLrc(mismatched.syncedLyrics)
    if (text) {
      return {
        trackName: mismatched.trackName,
        artistName: mismatched.artistName,
        albumName: mismatched.albumName,
        duration: mismatched.duration,
        plainLyrics: text,
        syncedLyrics: null,
        durationMismatch: true,
      }
    }
  }
  return null
}

/** Raw free-text search hits for a track; the caller applies the strict match. */
async function searchRecords(trackName: string, artistName: string): Promise<LrclibRecord[]> {
  const params = new URLSearchParams({ q: artistName ? `${artistName} ${trackName}` : trackName })
  const list = await request<LrclibRecord[]>(`${API}/search?${params}`)
  return Array.isArray(list) ? list : []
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
  const lyrics: Lyrics = { synced, plain }
  if (typeof record.duration === 'number' && Number.isFinite(record.duration) && record.duration > 0) {
    lyrics.providerDuration = Math.round(record.duration * 100) / 100
  }
  if (record.durationMismatch) lyrics.durationMismatch = true
  return lyrics
}

/** Exact `/get` and free-text `/search` run in parallel, then the strict matcher picks a record. */
async function lookup(trackName: string, artistName: string, duration: number): Promise<LrclibRecord | null> {
  const [exact, list] = await Promise.all([
    artistName ? request<LrclibRecord>(exactUrl(trackName, artistName, duration)) : Promise.resolve(null),
    searchRecords(trackName, artistName),
  ])
  return pickBestRecord([exact, ...list], trackName, artistName, duration)
}

export interface LyricsLookupAttempt {
  title: string
  artist: string
}

/**
 * The exact title / artist spellings tried by `fetchLyrics`, in order:
 * cleaned title with cleaned full artist → cleaned title with primary artist → the original raw
 * values. Identical pairs collapse and empty titles are dropped. The Admin Panel shows these
 * spellings so an admin can share the exact working query with a user.
 */
export function buildLyricsAttempts(trackName: string, artistName: string): LyricsLookupAttempt[] {
  // Run the display metadata through the shared sanitiser first, so the lookup matches on the clean
  // song title / artist rather than a provider's "(Official Video) [4K]"-noisy string.
  const clean = cleanTrackMetadata(trackName, artistName)
  const cleanedTitle = cleanForLyricsQuery(clean.title)
  const attempts: LyricsLookupAttempt[] = []
  const addAttempt = (title: string, artist: string) => {
    if (!title) return
    if (attempts.some((a) => a.title === title && a.artist === artist)) return
    attempts.push({ title, artist })
  }
  addAttempt(cleanedTitle, cleanForLyricsQuery(clean.artist))
  addAttempt(cleanedTitle, primaryArtist(clean.artist))
  addAttempt(trackName.trim(), artistName.trim())
  return attempts
}

/** Look a track up on LRCLIB; `null` means the database has nothing for it. */
export async function fetchLyrics(query: LyricsQuery): Promise<Lyrics | null> {
  const attempts = buildLyricsAttempts(query.trackName, query.artistName)
  if (attempts.length === 0) return null

  // Keep a plain-only fallback while the remaining attempts look for a duration-verified synced
  // record; a synced match returns at once.
  let fallback: Lyrics | null = null
  for (const { title, artist } of attempts) {
    const record = await lookup(title, artist, query.duration)
    const lyrics = record ? toLyrics(record) : null
    if (!lyrics) continue
    // Return the provider timestamps as parsed. The renderer normalises against the actual audio
    // duration, so a cached copy is never baked with a wrong metadata hint.
    if (lyrics.synced.length > 0) return lyrics
    if (!fallback) fallback = lyrics
  }
  if (!fallback) {
    recordMonitorEvent({
      type: 'lyrics_not_found',
      title: query.trackName,
      artist: query.artistName,
    })
  }
  return fallback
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
export async function searchLyricsOnline(query: string, limit = 8, signal?: AbortSignal): Promise<LyricHit[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const params = new URLSearchParams({ q: trimmed })
  let list: LrclibRecord[] | null
  try {
    list = await request<LrclibRecord[]>(`${API}/search?${params}`, signal)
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
