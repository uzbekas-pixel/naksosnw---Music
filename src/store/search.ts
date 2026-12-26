import { create } from 'zustand'
import { onScopeChange } from '@/lib/accountScope'
import { peekOnlineSearch, resolveYouTube, searchOnline, searchOnlineChecked, youtubeVideoId } from '@/services/discovery'
import {
  findLyricSnippet,
  readCachedLyrics,
  readSubmittedLyrics,
  searchLyricsOnline,
  type Lyrics,
  type LyricHit,
} from '@/services/lyrics'
import { cleanTrackMetadata, isSameTrack } from '@/services/trackMetadata'
import { normalize, useLibrary } from '@/store/library'
import { useRecentSearches } from '@/store/recentSearches'
import type { Track } from '@/data/types'

/**
 * Online search results for the library's main search bar. Keystrokes are debounced so a lookup
 * fires only once the user pauses, and a monotonic request id discards any response that a newer
 * query has already superseded. Typing again also *aborts* the in-flight network request (so a slow
 * lookup for a half-typed query stops burning bandwidth the moment the query changes), and a query
 * with a cached answer paints from that cache instantly instead of showing a spinner. A pasted
 * YouTube link is resolved to its audio stream instead of being run through the text search.
 *
 * A phrase-like query ("words that could be a lyric line") additionally runs a lyrics search — over
 * the locally cached / user-submitted lyrics and LRCLIB's free-text endpoint — and the matching
 * songs are blended in behind the direct hits, each carrying the lyric line that earned its place.
 */

/** Wait for the user to stop typing before hitting the network. */
const DEBOUNCE_MS = 150

/** A lyric phrase is usually several words; one or two is nearly always a title/artist search. */
const MIN_LYRIC_WORDS = 3

/** Caps how many lyric hits are resolved into playable tracks, to bound the extra network calls. */
const LYRIC_RESOLVE_LIMIT = 5

export type OnlineSearchStatus = 'idle' | 'loading' | 'ready'

interface OnlineSearchState {
  status: OnlineSearchStatus
  /** Tracks for the last completed query; cleared while a new one is in flight. */
  results: Track[]
  /** trackId → the lyric line that matched, so a row can show *why* it matched. */
  snippets: Record<string, string>
  /** True when the last lookup returned nothing because providers / the network failed. */
  failed: boolean
  /** Queue a lookup for a query; the request itself is debounced. */
  run: (query: string) => void
  /** Drop the results and cancel any pending lookup. */
  clear: () => void
}

/** A resolved lyric match: a playable track and the line the query was found in. */
interface LyricMatch {
  track: Track
  snippet: string
}

let timer: number | undefined
/** Bumped on every run/clear; a response whose id is stale is thrown away. */
let requestId = 0
/** Aborts the network request of the query currently in flight, so a new keystroke cancels it. */
let controller: AbortController | null = null

/** Cancel whatever online lookup is in flight; the next `run` starts a fresh one. */
function abortInflight(): void {
  controller?.abort()
  controller = null
}

function hasEnoughWords(query: string): boolean {
  return query.split(/\s+/).filter(Boolean).length >= MIN_LYRIC_WORDS
}

/** Library tracks whose cached or submitted lyrics contain the phrase, with the matched line. */
function localLyricMatches(query: string): LyricMatch[] {
  const out: LyricMatch[] = []
  for (const track of useLibrary.getState().tracks) {
    const lyrics: Lyrics | undefined =
      readCachedLyrics(track.id) ?? readSubmittedLyrics(track.title, track.artist)?.lyrics
    if (!lyrics) continue
    const snippet = findLyricSnippet(lyrics, query)
    if (snippet) out.push({ track, snippet })
  }
  return out
}

/** Resolve a lyric hit to a playable track: an existing library match first, else an online lookup. */
async function resolveLyricHit(hit: LyricHit, signal?: AbortSignal): Promise<Track | null> {
  // Look the song up by its clean title / artist, so LRCLIB's noisy variants still match the
  // library and the online search.
  const { title: cleanTitle, artist: cleanArtist } = cleanTrackMetadata(hit.trackName, hit.artistName)
  const title = normalize(cleanTitle)
  const artist = normalize(cleanArtist)
  const local = useLibrary
    .getState()
    .tracks.find((track) => normalize(track.title) === title && normalize(track.artist) === artist)
  if (local) return local
  if (signal?.aborted) return null
  const [best] = await searchOnline(`${cleanArtist} ${cleanTitle}`, 3, signal)
  return best ?? null
}

/** Lyric tracks for a phrase: local cache/submissions first, then resolved online LRCLIB hits. */
async function collectLyricTracks(query: string, signal?: AbortSignal): Promise<LyricMatch[]> {
  const matches = localLyricMatches(query)
  const seen = new Set(matches.map((match) => match.track.id))
  const hits = (await searchLyricsOnline(query, undefined, signal)).slice(0, LYRIC_RESOLVE_LIMIT)
  if (signal?.aborted) return []
  const resolved = await Promise.all(hits.map((hit) => resolveLyricHit(hit, signal)))
  if (signal?.aborted) return []
  hits.forEach((hit, index) => {
    const track = resolved[index]
    if (!track) return
    const existing = matches.find((match) => match.track.id === track.id)
    if (existing) {
      // A fresh LRCLIB line beats a locally cached one for the preview.
      existing.snippet = hit.snippet
      return
    }
    if (seen.has(track.id)) return
    seen.add(track.id)
    matches.push({ track, snippet: hit.snippet })
  })
  return matches
}

export const useOnlineSearch = create<OnlineSearchState>((set) => {
  const execute = async (query: string, id: number, signal: AbortSignal) => {
    const isLink = Boolean(youtubeVideoId(query))
    // Lyrics are searched only for phrase-like text, never for a pasted link.
    const wantsLyrics = !isLink && hasEnoughWords(query)
    // Start the lyric lookup alongside the direct search, but never wait for it before showing the
    // direct results: the base pool is painted as soon as it lands and lyric matches blend in after.
    const lyricPromise: Promise<LyricMatch[]> = wantsLyrics
      ? collectLyricTracks(query, signal).catch(() => [])
      : Promise.resolve([])

    let base: Track[] = []
    let failed = false
    if (isLink) {
      const resolved = await resolveYouTube(query)
      base = resolved?.tracks ?? []
      failed = !resolved
    } else {
      const checked = await searchOnlineChecked(query, signal)
      base = checked.tracks
      failed = checked.failed
    }
    if (id !== requestId || signal.aborted) return // superseded or cancelled while in flight

    const snippets: Record<string, string> = {}
    set({ status: 'ready', results: [...base], snippets, failed })
    // Remember what was searched (never a pasted link) so the empty state can offer it again.
    if (!isLink) useRecentSearches.getState().add(query)
    if (!wantsLyrics) return

    const lyricMatches = await lyricPromise
    if (id !== requestId || signal.aborted || lyricMatches.length === 0) return

    const results = [...base]
    for (const { track, snippet } of lyricMatches) {
      snippets[track.id] = snippet // annotate even a duplicate, so a direct hit still shows its line
      // Blend a lyric hit in only when the same song isn't already listed — matched by the canonical
      // artist + core title, not merely the track id, so a different provider's upload can't double it.
      if (results.some((existing) => existing.id === track.id || isSameTrack(existing, track))) continue
      results.push(track)
    }
    set({ status: 'ready', results, snippets, failed: false })
  }

  return {
    status: 'idle',
    results: [],
    snippets: {},
    failed: false,

    run: (query) => {
      if (timer !== undefined) window.clearTimeout(timer)
      abortInflight()
      const trimmed = query.trim()
      const id = ++requestId
      if (!trimmed) {
        set({ status: 'idle', results: [], snippets: {}, failed: false })
        return
      }
      // A cached answer for this exact query is shown at once — 0 ms, no spinner — while the
      // debounced lookup below revalidates it. With no cache the previous query's rows no longer
      // match what is being typed, so they are cleared right away.
      const cached = peekOnlineSearch(trimmed)
      set({ status: cached ? 'ready' : 'loading', results: cached ?? [], snippets: {}, failed: false })
      timer = window.setTimeout(() => {
        controller = new AbortController()
        void execute(trimmed, id, controller.signal)
      }, DEBOUNCE_MS)
    },

    clear: () => {
      if (timer !== undefined) window.clearTimeout(timer)
      abortInflight()
      requestId++
      set({ status: 'idle', results: [], snippets: {}, failed: false })
    },
  }
})

// Account switch: cancel any lookup and drop in-memory search results that may include the previous
// account's library matches.
onScopeChange(() => {
  useOnlineSearch.getState().clear()
})
