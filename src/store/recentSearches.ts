import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange } from '@/lib/accountScope'

/** How many recent queries are kept; older ones fall off as new searches arrive. */
const MAX_RECENT = 10

interface RecentSearchesState {
  /** Recent queries, newest first, de-duplicated case-insensitively. */
  queries: string[]
  /** Record a query; blank strings and duplicates (moved to the front) are handled here. */
  add: (query: string) => void
  /** Remove one query (the `×` on its chip). */
  remove: (query: string) => void
  /** Wipe the whole list ("Clear all"). */
  clear: () => void
}

/**
 * Recent search queries, persisted to `localStorage` so they survive reloads. Kept deliberately small
 * (ten entries) and de-duplicated, so the search drawer's empty state stays tidy.
 */
export const useRecentSearches = create<RecentSearchesState>()(
  persist(
    (set) => ({
      queries: [],

      add: (query) =>
        set((s) => {
          const trimmed = query.trim()
          if (!trimmed) return s
          const lower = trimmed.toLowerCase()
          const rest = s.queries.filter((q) => q.toLowerCase() !== lower)
          return { queries: [trimmed, ...rest].slice(0, MAX_RECENT) }
        }),

      remove: (query) => set((s) => ({ queries: s.queries.filter((q) => q !== query) })),

      clear: () => set({ queries: [] }),
    }),
    {
      name: 'monolith:recent-searches',
      storage: createScopedStorage(() => localStorage),
      version: 1,
    },
  ),
)

// Recent searches are per account: clear and load the new account's own list on a switch.
onScopeChange(() => {
  useRecentSearches.setState({ queries: [] })
  void useRecentSearches.persist.rehydrate()
})
