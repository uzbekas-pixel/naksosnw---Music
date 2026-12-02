import { create } from 'zustand'
import { resolveYouTube, searchOnline, youtubeVideoId } from '@/services/discovery'
import type { Track } from '@/data/types'

/**
 * Online search results for the library's main search bar. Keystrokes are debounced so a lookup
 * fires only once the user pauses, and a monotonic request id discards any response that a newer
 * query has already superseded. A pasted YouTube link is resolved to its audio stream instead of
 * being run through the text search.
 */

/** Wait for the user to stop typing before hitting the network. */
const DEBOUNCE_MS = 350

export type OnlineSearchStatus = 'idle' | 'loading' | 'ready'

interface OnlineSearchState {
  status: OnlineSearchStatus
  /** Tracks for the last completed query; cleared while a new one is in flight. */
  results: Track[]
  /** Queue a lookup for a query; the request itself is debounced. */
  run: (query: string) => void
  /** Drop the results and cancel any pending lookup. */
  clear: () => void
}

let timer: number | undefined
/** Bumped on every run/clear; a response whose id is stale is thrown away. */
let requestId = 0

export const useOnlineSearch = create<OnlineSearchState>((set) => {
  const execute = async (query: string, id: number) => {
    let tracks: Track[]
    if (youtubeVideoId(query)) {
      tracks = (await resolveYouTube(query))?.tracks ?? []
    } else {
      tracks = await searchOnline(query)
    }
    if (id !== requestId) return // superseded while the request was in flight
    set({ status: 'ready', results: tracks })
  }

  return {
    status: 'idle',
    results: [],

    run: (query) => {
      if (timer !== undefined) window.clearTimeout(timer)
      const trimmed = query.trim()
      const id = ++requestId
      if (!trimmed) {
        set({ status: 'idle', results: [] })
        return
      }
      // The previous query's rows no longer match what is being typed, so clear them right away.
      set({ status: 'loading', results: [] })
      timer = window.setTimeout(() => {
        void execute(trimmed, id)
      }, DEBOUNCE_MS)
    },

    clear: () => {
      if (timer !== undefined) window.clearTimeout(timer)
      requestId++
      set({ status: 'idle', results: [] })
    },
  }
})
