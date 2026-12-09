import { create } from 'zustand'
import { persist } from 'zustand/middleware'

const STORAGE_KEY = 'monolith:admin'

/** Fallback password for local testing when `VITE_ADMIN_PASSWORD` is not configured. */
const DEFAULT_PASSWORD = '0000'

/**
 * Admin password. Vite only forwards `VITE_*` variables to the client, so this is safe to bundle:
 * it is a gate for the local override panel, not a secret boundary.
 */
const ADMIN_PASSWORD: string = String(import.meta.env.VITE_ADMIN_PASSWORD ?? DEFAULT_PASSWORD)

/** Custom photo / biography / display name for one artist, keyed by `artistKey(name)`. */
export interface ArtistOverride {
  imageUrl?: string
  bio?: string
  displayName?: string
}

interface AdminState {
  /** True while the admin session is active (never persisted across reloads). */
  isAdmin: boolean
  /** Per-artist overrides, persisted in localStorage. */
  artistOverrides: Record<string, ArtistOverride>
  /** Unlock admin mode when `password` matches the configured admin password. */
  login: (password: string) => void
  /** End the admin session. */
  logout: () => void
  /** Merge a partial override for `key`, keeping any fields the patch omits. */
  setArtistOverride: (key: string, override: Partial<ArtistOverride>) => void
  /** Drop every override for `key`, restoring the automatic API image and bio. */
  removeArtistOverride: (key: string) => void
}

export const useAdmin = create<AdminState>()(
  persist(
    (set) => ({
      isAdmin: false,
      artistOverrides: {},

      login: (password) => {
        set({ isAdmin: password === ADMIN_PASSWORD })
      },

      logout: () => set({ isAdmin: false }),

      setArtistOverride: (key, override) =>
        set((state) => ({
          artistOverrides: {
            ...state.artistOverrides,
            [key]: { ...state.artistOverrides[key], ...override },
          },
        })),

      removeArtistOverride: (key) =>
        set((state) => {
          const next = { ...state.artistOverrides }
          delete next[key]
          return { artistOverrides: next }
        }),
    }),
    {
      name: STORAGE_KEY,
      // The overrides survive a reload; the admin session does not — unlocking is required again.
      partialize: (state) => ({ artistOverrides: state.artistOverrides }),
    },
  ),
)