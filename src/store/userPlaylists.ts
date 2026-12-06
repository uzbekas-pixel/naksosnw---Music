import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Playlist } from '@/data/types'

export interface UserPlaylist extends Playlist {
  createdAt: number
  updatedAt: number
}

interface UserPlaylistsState {
  playlists: UserPlaylist[]
  create: (name: string, trackIds?: string[]) => string
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  addTrack: (id: string, trackId: string) => void
  removeTrack: (id: string, trackId: string) => void
  /** Set a custom cover (data URL), or pass undefined to fall back to the derived cover. */
  setArtwork: (id: string, artwork: string | undefined) => void
  /** Union in playlists pulled from the cloud; the newer `updatedAt` wins per id. */
  mergeFromCloud: (incoming: UserPlaylist[]) => void
}

const STORAGE_KEY = 'monolith:playlists'

function cleanName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Untitled playlist'
}

function newId(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return `my-${uuid}`
}

export const useUserPlaylists = create<UserPlaylistsState>()(
  persist(
    (set) => ({
      playlists: [],

      create: (name, trackIds = []) => {
        const id = newId()
        const now = Date.now()
        set((s) => ({
          playlists: [
            ...s.playlists,
            { id, name: cleanName(name), trackIds: Array.from(new Set(trackIds)), createdAt: now, updatedAt: now },
          ],
        }))
        return id
      },

      rename: (id, name) =>
        set((s) => ({
          playlists: s.playlists.map((p) => (p.id === id ? { ...p, name: cleanName(name), updatedAt: Date.now() } : p)),
        })),

      remove: (id) => set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) })),

      addTrack: (id, trackId) =>
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id !== id || p.trackIds.includes(trackId)
              ? p
              : { ...p, trackIds: [...p.trackIds, trackId], updatedAt: Date.now() },
          ),
        })),

      removeTrack: (id, trackId) =>
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id !== id ? p : { ...p, trackIds: p.trackIds.filter((t) => t !== trackId), updatedAt: Date.now() },
          ),
        })),

      setArtwork: (id, artwork) =>
        set((s) => ({
          playlists: s.playlists.map((p) => (p.id === id ? { ...p, artwork, updatedAt: Date.now() } : p)),
        })),

      mergeFromCloud: (incoming) =>
        set((s) => {
          const byId = new Map(s.playlists.map((p) => [p.id, p]))
          let changed = false
          for (const p of incoming) {
            const existing = byId.get(p.id)
            if (!existing) {
              byId.set(p.id, p)
              changed = true
            } else if (p.updatedAt > existing.updatedAt) {
              byId.set(p.id, p)
              changed = true
            }
          }
          return changed ? { playlists: Array.from(byId.values()) } : s
        }),
    }),
    { name: STORAGE_KEY, version: 1 },
  ),
)

// Keep other tabs / the installed PWA in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) void useUserPlaylists.persist.rehydrate()
  })
}