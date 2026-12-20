import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange } from '@/lib/accountScope'
import type { Track } from '@/data/types'

interface HistoryState {
  /** Tracks heard during this session, oldest first. */
  entries: Track[]
  /** Append a track that just started playing. */
  push: (track: Track) => void
  /** Wipe the session history. */
  clear: () => void
}

/** Keeps a long session bounded without dropping the most recent plays. */
const MAX_ENTRIES = 100

/**
 * Session listening history. Backed by `sessionStorage` so the list survives reloads within the
 * same tab but resets automatically when the app is closed and reopened from scratch.
 */
export const useHistory = create<HistoryState>()(
  persist(
    (set) => ({
      entries: [],

      push: (track) =>
        set((s) => {
          // Collapse consecutive repeats (repeat-one, re-selecting the same track).
          if (s.entries[s.entries.length - 1]?.id === track.id) return s
          const entries = [...s.entries, track]
          return { entries: entries.length > MAX_ENTRIES ? entries.slice(entries.length - MAX_ENTRIES) : entries }
        }),

      clear: () => set({ entries: [] }),
    }),
    {
      name: 'monolith:history',
      storage: createScopedStorage(() => sessionStorage),
      version: 1,
    },
  ),
)

// Session history belongs to one account: drop it and load the new account's list on a switch.
onScopeChange(() => {
  useHistory.setState({ entries: [] })
  void useHistory.persist.rehydrate()
})
