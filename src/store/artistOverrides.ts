import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** Kept from the old admin store so overrides already saved on a device survive the upgrade. */
const STORAGE_KEY = 'monolith:admin'

/** Custom photo / display name for one artist, keyed by `artistKey(name)`; legacy `bio` is kept for compatibility. */
export interface ArtistOverride {
  imageUrl?: string
  bio?: string
  displayName?: string
  /** Edits are stamped so the image URL can be cache-busted (`?v=`). */
  updatedAt?: number
}

type Overrides = Record<string, ArtistOverride>

interface ArtistOverridesState {
  /** Shared overrides published by the admin account, read from the database for every user. */
  cloud: Overrides
  /** Overrides saved only on this device (Admin Panel on localhost without a verified admin). */
  local: Overrides
  /** `cloud` with `local` layered on top — what every view renders. */
  artistOverrides: Overrides
  setCloud: (all: Overrides) => void
  setCloudOverride: (key: string, override: ArtistOverride | null) => void
  setLocalOverride: (key: string, override: ArtistOverride | null) => void
}

function merge(cloud: Overrides, local: Overrides): Overrides {
  const out: Overrides = { ...cloud }
  for (const [key, value] of Object.entries(local)) out[key] = { ...cloud[key], ...value }
  return out
}

function isEmpty(override: ArtistOverride | null): override is null {
  return !override || (!override.displayName && !override.imageUrl && !override.bio)
}

function withEntry(all: Overrides, key: string, override: ArtistOverride | null): Overrides {
  const next = { ...all }
  if (isEmpty(override)) delete next[key]
  else next[key] = override
  return next
}

export const useArtistOverrides = create<ArtistOverridesState>()(
  persist(
    (set) => ({
      cloud: {},
      local: {},
      artistOverrides: {},

      setCloud: (cloud) => set((s) => ({ cloud, artistOverrides: merge(cloud, s.local) })),

      setCloudOverride: (key, override) =>
        set((s) => {
          const stamped = override && !isEmpty(override) ? { ...override, updatedAt: override.updatedAt ?? Date.now() } : null
          const cloud = withEntry(s.cloud, key, stamped)
          // A published edit supersedes any device-only edit of the same artist.
          const local = withEntry(s.local, key, null)
          return { cloud, local, artistOverrides: merge(cloud, local) }
        }),

      setLocalOverride: (key, override) =>
        set((s) => {
          const stamped = override && !isEmpty(override) ? { ...override, updatedAt: override.updatedAt ?? Date.now() } : null
          const local = withEntry(s.local, key, stamped)
          return { local, artistOverrides: merge(s.cloud, local) }
        }),
    }),
    {
      name: STORAGE_KEY,
      partialize: (s) => ({ cloud: s.cloud, local: s.local }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as { cloud?: Overrides; local?: Overrides; artistOverrides?: Overrides }
        const cloud = p.cloud ?? {}
        // Older builds stored device overrides as `artistOverrides`.
        const local = p.local ?? p.artistOverrides ?? {}
        return { ...current, cloud, local, artistOverrides: merge(cloud, local) }
      },
    },
  ),
)
