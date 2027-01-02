import { useMemo } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange, scopedKey } from '@/lib/accountScope'
import { artistKey } from '@/lib/artists'

export interface LikedArtist {
  /** Display spelling stored at the time of liking. */
  name: string
  /** Milliseconds timestamp, newest first in the Liked view. */
  at: number
}

interface ArtistLikesState {
  liked: Record<string, LikedArtist>
  toggle: (name: string) => void
  /** Union in artist likes pulled from the cloud, keeping the newest timestamp per artist. */
  merge: (incoming: Record<string, LikedArtist>) => void
}

const STORAGE_KEY = 'monolith:artist-likes'

function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim()
}

export const useArtistLikes = create<ArtistLikesState>()(
  persist(
    (set) => ({
      liked: {},
      toggle: (name) =>
        set((s) => {
          const display = cleanName(name)
          const key = artistKey(display)
          if (!key) return s
          const next = { ...s.liked }
          if (key in next) delete next[key]
          else next[key] = { name: display, at: Date.now() }
          return { liked: next }
        }),
      merge: (incoming) =>
        set((s) => {
          const next = { ...s.liked }
          let changed = false
          for (const [key, entry] of Object.entries(incoming)) {
            if (!entry || typeof entry.name !== 'string' || !Number.isFinite(entry.at)) continue
            const clean = cleanName(entry.name)
            if (!clean) continue
            const current = next[key]
            if (!current || current.at < entry.at) {
              next[key] = { name: clean, at: entry.at }
              changed = true
            }
          }
          return changed ? { liked: next } : s
        }),
    }),
    { name: STORAGE_KEY, storage: createScopedStorage(() => localStorage), version: 1 },
  ),
)

// Account changes start from a clean store, then load only that account's liked artists.
onScopeChange(() => {
  useArtistLikes.setState({ liked: {} })
  void useArtistLikes.persist.rehydrate()
})

// Keep multiple tabs / the installed PWA in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === scopedKey(STORAGE_KEY)) void useArtistLikes.persist.rehydrate()
  })
}

export const useIsArtistLiked = (name: string) => {
  const key = artistKey(name)
  return useArtistLikes((s) => Boolean(key) && key in s.liked)
}

/** Liked artists, newest first. */
export function useLikedArtists(): LikedArtist[] {
  const liked = useArtistLikes((s) => s.liked)
  return useMemo(
    () =>
      Object.entries(liked)
        .sort((a, b) => b[1].at - a[1].at)
        .map(([, entry]) => entry),
    [liked],
  )
}
