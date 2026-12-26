import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange, scopedKey } from '@/lib/accountScope'
import type { Playlist } from '@/data/types'

export interface UserPlaylist extends Playlist {
  createdAt: number
  updatedAt: number
}

interface UserPlaylistsState {
  playlists: UserPlaylist[]
  /**
   * Tombstones for deleted playlists (id → deletion epoch ms). Deleting a playlist is a two-step
   * operation — drop it locally here and delete its cloud row in `cloudSync` — and the tombstone
   * outlives a reload in between, so a cloud pull that lands before the delete is confirmed can
   * never resurrect the playlist. Cleared once the cloud delete has gone through.
   */
  deletedIds: Record<string, number>
  /**
   * Tombstones by canonical playlist name (name → deletion epoch ms). A deleted playlist can still
   * have another cloud row with the same name (a duplicate from another device or an earlier sync),
   * so deleting only by id would let that same-name row come back empty after a pull. Name tombstones
   * stop that resurrection; a newer re-creation of the same name has a newer `updatedAt` and passes.
   */
  deletedNames: Record<string, number>
  create: (name: string, trackIds?: string[]) => string
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  addTrack: (id: string, trackId: string) => void
  removeTrack: (id: string, trackId: string) => void
  /** Move a track one slot up (-1) or down (1) inside a playlist; bumps `updatedAt` for sync. */
  moveTrack: (id: string, trackId: string, direction: -1 | 1) => void
  /** Set a custom cover (data URL), or pass undefined to fall back to the derived cover. */
  setArtwork: (id: string, artwork: string | undefined) => void
  /**
   * Union in playlists pulled from the cloud; the newer `updatedAt` wins per id. Tombstoned ids are
   * never restored, and a cloud copy whose canonical name already exists locally is folded into
   * that local playlist instead of adding a second one. Returns the ids of the folded (redundant)
   * cloud rows so the caller can delete them from the account too.
   */
  mergeFromCloud: (incoming: UserPlaylist[]) => string[]
  /** Prune tombstones for the given ids (kept as long as they can still block a stale cloud row). */
  clearDeleted: (ids: string[]) => void
}

const STORAGE_KEY = 'monolith:playlists'

/** Newest tombstones only, so the map can never grow without bound over a long-lived account. */
const MAX_TOMBSTONES = 300

function cleanName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Untitled playlist'
}

/** Canonical key for a playlist name — case- and whitespace-insensitive, so duplicates collide. */
function canonicalName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLocaleLowerCase()
}

/** Drop the oldest tombstones once there are more than {@link MAX_TOMBSTONES}. */
function capTombstones(map: Record<string, number>): Record<string, number> {
  const keys = Object.keys(map)
  if (keys.length <= MAX_TOMBSTONES) return map
  const trimmed: Record<string, number> = {}
  for (const key of keys.sort((a, b) => map[b] - map[a]).slice(0, MAX_TOMBSTONES)) trimmed[key] = map[key]
  return trimmed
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
      deletedIds: {},
      deletedNames: {},

      create: (name, trackIds = []) => {
        const id = newId()
        const now = Date.now()
        set((s) => {
          const cleaned = cleanName(name)
          // A fresh creation supersedes an earlier tombstone for the same name (the newer `updatedAt`
          // already lets this playlist through), so drop that name tombstone to keep the map tidy.
          const deletedNames = { ...(s.deletedNames ?? {}) }
          delete deletedNames[canonicalName(cleaned)]
          return {
            playlists: [
              ...s.playlists,
              { id, name: cleaned, trackIds: Array.from(new Set(trackIds)), createdAt: now, updatedAt: now },
            ],
            deletedNames,
          }
        })
        return id
      },

      rename: (id, name) =>
        set((s) => ({
          playlists: s.playlists.map((p) => (p.id === id ? { ...p, name: cleanName(name), updatedAt: Date.now() } : p)),
        })),

      remove: (id) =>
        set((s) => {
          const target = s.playlists.find((p) => p.id === id)
          const now = Date.now()
          return {
            playlists: s.playlists.filter((p) => p.id !== id),
            // Remember the deletion so a cloud pull arriving before the row is actually deleted can
            // never bring the playlist back (see `deletedIds`).
            deletedIds: capTombstones({ ...(s.deletedIds ?? {}), [id]: now }),
            // Also remember the name, so another cloud row with the same name cannot resurrect it.
            deletedNames: target
              ? capTombstones({ ...(s.deletedNames ?? {}), [canonicalName(target.name)]: now })
              : (s.deletedNames ?? {}),
          }
        }),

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

      moveTrack: (id, trackId, direction) =>
        set((s) => {
          const p = s.playlists.find((x) => x.id === id)
          if (!p) return s
          const from = p.trackIds.indexOf(trackId)
          const to = from + direction
          if (from < 0 || to < 0 || to >= p.trackIds.length) return s
          const trackIds = [...p.trackIds]
          const moved = trackIds[from]
          trackIds[from] = trackIds[to]
          trackIds[to] = moved
          return {
            playlists: s.playlists.map((x) => (x.id === id ? { ...x, trackIds, updatedAt: Date.now() } : x)),
          }
        }),

      setArtwork: (id, artwork) =>
        set((s) => ({
          playlists: s.playlists.map((p) => (p.id === id ? { ...p, artwork, updatedAt: Date.now() } : p)),
        })),

      mergeFromCloud: (incoming) => {
        const absorbed: string[] = []
        set((s) => {
          const deletedIds = s.deletedIds ?? {}
          const deletedNames = s.deletedNames ?? {}
          const byId = new Map(s.playlists.map((p) => [p.id, p]))
          const byName = new Map<string, string>()
          for (const p of s.playlists) {
            const key = canonicalName(p.name)
            if (!byName.has(key)) byName.set(key, p.id)
          }
          let changed = false
          for (const p of incoming) {
            // A playlist deleted on this device is never pulled back in: its tombstone is at least
            // as new as the cloud row, so the pull is ignored until the row is really deleted.
            const tombstone = deletedIds[p.id]
            if (tombstone !== undefined && tombstone >= p.updatedAt) {
              // Still in the cloud even though it was deleted here: report the stale row so the
              // caller deletes it remotely too, and never restore it locally.
              absorbed.push(p.id)
              continue
            }

            const existing = byId.get(p.id)
            if (existing) {
              if (p.updatedAt > existing.updatedAt) {
                byId.set(p.id, p)
                changed = true
              }
              continue
            }

            // A cloud copy sharing a deleted playlist's name is the same logical playlist (e.g. a
            // duplicate row from another device or an older sync). Skip it and report it so the
            // stale cloud row is removed too, instead of bringing an empty copy back.
            const canonical = canonicalName(p.name)
            const nameTombstone = deletedNames[canonical]
            if (nameTombstone !== undefined && nameTombstone >= p.updatedAt) {
              absorbed.push(p.id)
              continue
            }

            // A cloud copy whose canonical name already exists here is the same logical playlist
            // from another device: fold it in (union the tracks, keep the newest metadata) instead
            // of appending a duplicate, then report it so the redundant cloud row is removed too.
            const sibling = byName.get(canonical)
            if (sibling) {
              const target = byId.get(sibling)!
              byId.set(sibling, {
                ...target,
                artwork: target.artwork ?? p.artwork,
                description: target.description ?? p.description,
                trackIds: Array.from(new Set([...target.trackIds, ...p.trackIds])),
                updatedAt: Math.max(target.updatedAt, p.updatedAt),
              })
              absorbed.push(p.id)
              changed = true
              continue
            }

            byId.set(p.id, p)
            byName.set(canonicalName(p.name), p.id)
            changed = true
          }
          return changed ? { playlists: Array.from(byId.values()) } : s
        })
        return absorbed
      },

      clearDeleted: (ids) =>
        set((s) => {
          if (ids.length === 0) return s
          const next = { ...(s.deletedIds ?? {}) }
          for (const id of ids) delete next[id]
          return { deletedIds: next }
        }),
    }),
    { name: STORAGE_KEY, storage: createScopedStorage(() => localStorage), version: 1 },
  ),
)

// Account changes clear every playlist and tombstone in memory, then load only that account's own
// playlists and tombstones from its namespaced storage.
onScopeChange(() => {
  useUserPlaylists.setState({ playlists: [], deletedIds: {}, deletedNames: {} })
  void useUserPlaylists.persist.rehydrate()
})

// Keep other tabs / the installed PWA in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === scopedKey(STORAGE_KEY)) void useUserPlaylists.persist.rehydrate()
  })
}