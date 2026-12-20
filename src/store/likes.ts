import { useMemo } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange, scopedKey } from '@/lib/accountScope'
import type { Track } from '@/data/types'
import { useLibrary } from '@/store/library'

interface LikesState {
  likedAt: Record<string, number>   // trackId -> timestamp (for "recently liked" ordering)
  toggle: (id: string) => void
  /** Union in likes pulled from the cloud, keeping the newest timestamp per track. */
  merge: (incoming: Record<string, number>) => void
}

const STORAGE_KEY = 'monolith:likes'

export const useLikes = create<LikesState>()(
  persist(
    (set) => ({
      likedAt: {},
      toggle: (id) =>
        set((s) => {
          const next = { ...s.likedAt }
          if (id in next) delete next[id]
          else next[id] = Date.now()
          return { likedAt: next }
        }),
      merge: (incoming) =>
        set((s) => {
          const next = { ...s.likedAt }
          let changed = false
          for (const [id, at] of Object.entries(incoming)) {
            if ((next[id] ?? 0) < at) {
              next[id] = at
              changed = true
            }
          }
          return changed ? { likedAt: next } : s
        }),
    }),
    { name: STORAGE_KEY, storage: createScopedStorage(() => localStorage), version: 1 },
  ),
)

// Account changes start from a clean store, then load only that account's saved likes.
onScopeChange(() => {
  useLikes.setState({ likedAt: {} })
  void useLikes.persist.rehydrate()
})

// Keep multiple tabs / the installed PWA in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === scopedKey(STORAGE_KEY)) void useLikes.persist.rehydrate()
  })
}

export const useIsLiked = (id: string) => useLikes((s) => id in s.likedAt)

/** Liked tracks, newest first. Ids that no longer exist in the library are skipped. */
export function useLikedTracks(): Track[] {
  const likedAt = useLikes((s) => s.likedAt)
  const byId = useLibrary((s) => s.tracksById)
  return useMemo(
    () =>
      Object.entries(likedAt)
        .filter(([id]) => byId[id])
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => byId[id]),
    [likedAt, byId],
  )
}