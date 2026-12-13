import { create } from 'zustand'
import { persist } from 'zustand/middleware'

const STORAGE_KEY = 'monolith:admin'

/** Custom photo / biography / display name for one artist, keyed by `artistKey(name)`. */
export interface ArtistOverride {
  /**
   * Portrait location. Shared edits store a durable public URL (Supabase Storage), never a
   * device-local `data:`/`blob:` URL — so every user loads the same image.
   */
  imageUrl?: string
  bio?: string
  displayName?: string
  /**
   * Epoch ms of the last edit. Doubles as the image cache-buster (a replaced portrait gets a new
   * `?v=` suffix) and as the conflict key when the shared (cloud) rows are merged back in.
   */
  updatedAt?: number
}

/**
 * Global title / artist / artwork edit plus visibility flags for one track, keyed by the track id.
 * Mirrored from the shared `track_overrides` table so an admin's edit applies to every user.
 */
export interface TrackEdit {
  title?: string
  artist?: string
  /** Durable public URL of the custom cover (Supabase Storage), never a device-local data URL. */
  artwork?: string
  /** Hidden tracks are dropped from every user's library listing. */
  hidden?: boolean
  /** Featured tracks are lifted to the front of every user's library listing. */
  featured?: boolean
  /** Epoch ms of the last edit — the artwork cache-buster and the cloud-merge conflict key. */
  updatedAt?: number
}

interface AdminState {
  /** Per-artist overrides, persisted in localStorage and mirrored from the shared store. */
  artistOverrides: Record<string, ArtistOverride>
  /** Per-track overrides, persisted in localStorage and mirrored from the shared store. */
  trackOverrides: Record<string, TrackEdit>
  /** Merge a partial override for `key`, keeping any fields the patch omits. */
  setArtistOverride: (key: string, override: Partial<ArtistOverride>) => void
  /** Drop every override for `key`, restoring the automatic API image and bio. */
  removeArtistOverride: (key: string) => void
  /**
   * Merge a batch of overrides pulled from the shared store. A row only replaces the local entry
   * when it is at least as new (`updatedAt`), so an offline edit made here is never clobbered by a
   * stale pull while it is still being pushed.
   */
  mergeArtistOverrides: (incoming: Record<string, ArtistOverride>) => void
  /** Merge a partial track override for `key`, keeping any fields the patch omits. */
  setTrackOverride: (key: string, override: Partial<TrackEdit>) => void
  /** Drop every override for `key`, restoring the track's automatic metadata and visibility. */
  removeTrackOverride: (key: string) => void
  /** Merge a batch of track overrides pulled from the shared store (newer `updatedAt` wins). */
  mergeTrackOverrides: (incoming: Record<string, TrackEdit>) => void
}

export const useAdmin = create<AdminState>()(
  persist(
    (set) => ({
      artistOverrides: {},
      trackOverrides: {},

      setArtistOverride: (key, override) =>
        set((state) => ({
          artistOverrides: {
            ...state.artistOverrides,
            // Stamp every edit so the image URL changes (cache-buster) and the cloud merge can tell
            // which side is newer.
            [key]: { ...state.artistOverrides[key], ...override, updatedAt: Date.now() },
          },
        })),

      removeArtistOverride: (key) =>
        set((state) => {
          const next = { ...state.artistOverrides }
          delete next[key]
          return { artistOverrides: next }
        }),

      mergeArtistOverrides: (incoming) =>
        set((state) => {
          const keys = Object.keys(incoming)
          if (keys.length === 0) return state
          const next = { ...state.artistOverrides }
          for (const key of keys) {
            const remote = incoming[key]
            const local = next[key]
            if (!local || (remote.updatedAt ?? 0) >= (local.updatedAt ?? 0)) next[key] = remote
          }
          return { artistOverrides: next }
        }),

      setTrackOverride: (key, override) =>
        set((state) => ({
          trackOverrides: {
            ...state.trackOverrides,
            [key]: { ...state.trackOverrides[key], ...override, updatedAt: Date.now() },
          },
        })),

      removeTrackOverride: (key) =>
        set((state) => {
          const next = { ...state.trackOverrides }
          delete next[key]
          return { trackOverrides: next }
        }),

      mergeTrackOverrides: (incoming) =>
        set((state) => {
          const keys = Object.keys(incoming)
          if (keys.length === 0) return state
          const next = { ...state.trackOverrides }
          for (const key of keys) {
            const remote = incoming[key]
            const local = next[key]
            if (!local || (remote.updatedAt ?? 0) >= (local.updatedAt ?? 0)) next[key] = remote
          }
          return { trackOverrides: next }
        }),
    }),
    {
      name: STORAGE_KEY,
      // Only the overrides are mirrored locally (so they render instantly and work offline); access
      // to the Admin Panel itself is decided by `@/lib/adminAccess`, never by this store.
      partialize: (state) => ({
        artistOverrides: state.artistOverrides,
        trackOverrides: state.trackOverrides,
      }),
    },
  ),
)
