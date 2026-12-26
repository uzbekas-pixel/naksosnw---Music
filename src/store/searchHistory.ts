import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange } from '@/lib/accountScope'
import type { Track } from '@/data/types'

/** How many clicked search tracks are kept; older ones fall off as new picks arrive. */
const MAX_ENTRIES = 30

interface SearchHistoryState {
  /** Tracks explicitly selected from search results, newest first. */
  entries: Track[]
  /** Record one explicit search-result click; a repeated pick moves to the front. */
  add: (track: Track) => void
  /** Remove one track from the history list. */
  remove: (trackId: string) => void
  /** Wipe the whole list ("Clear history"). */
  clear: () => void
}

/**
 * Keep only the fields a history card and playback need. Full track objects can carry extra
 * runtime data; a compact snapshot stays small in localStorage.
 */
function snapshot(track: Track): Track {
  const entry: Track = {
    id: track.id,
    title: track.title,
    artist: track.artist,
    src: track.src,
  }
  if (track.duration && Number.isFinite(track.duration)) entry.duration = track.duration
  if (track.artwork) entry.artwork = track.artwork
  if (track.albumId) entry.albumId = track.albumId
  if (track.online) entry.online = true
  if (track.local) entry.local = true
  if (track.isShortPreview) entry.isShortPreview = true
  return entry
}

/** True when a track is safe to play later from a saved snapshot. */
function isUsablePick(track: Track | null | undefined): track is Track {
  if (!track || typeof track.id !== 'string' || !track.id) return false
  if (typeof track.title !== 'string' || !track.title.trim()) return false
  if (typeof track.artist !== 'string' || !track.artist.trim()) return false
  if (typeof track.src !== 'string' || !track.src) return false
  // Blob URLs die with the tab and script URLs are unsafe; neither belongs in saved history.
  return !/^(blob:|javascript:)/i.test(track.src)
}

/**
 * Tracks the user explicitly clicked in search results. Only the clicked item is recorded;
 * tracks that play afterwards through the queue, Smart Wave or autoplay are never added here.
 * Persisted per account (or guest), so History stays isolated between accounts on one device.
 */
export const useSearchHistory = create<SearchHistoryState>()(
  persist(
    (set) => ({
      entries: [],

      add: (track) => {
        if (!isUsablePick(track)) return
        set((s) => {
          const entry = snapshot(track)
          const rest = s.entries.filter((item) => item.id !== entry.id)
          return { entries: [entry, ...rest].slice(0, MAX_ENTRIES) }
        })
      },

      remove: (trackId) => set((s) => ({ entries: s.entries.filter((item) => item.id !== trackId) })),

      clear: () => set({ entries: [] }),
    }),
    {
      name: 'monolith:search-history',
      storage: createScopedStorage(() => localStorage),
      version: 1,
    },
  ),
)

// Search history belongs to one account: clear and load that account's own list on a switch.
onScopeChange(() => {
  useSearchHistory.setState({ entries: [] })
  void useSearchHistory.persist.rehydrate()
})
