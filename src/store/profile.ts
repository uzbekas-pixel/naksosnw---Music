import { create } from 'zustand'
import { persist } from 'zustand/middleware'

const STORAGE_KEY = 'monolith:profile'

/** Keep pasted prose from bloating the header or the localStorage payload. */
const NAME_MAX = 40
const BIO_MAX = 120

/** Collapse runs of whitespace and clamp to `max`, so stored text is always tidy. */
function clean(raw: string, max: number): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, max)
}

interface ProfileState {
  /** Nickname shown in the home greeting and on the profile sheet. */
  name: string
  /** Short bio / status line. */
  bio: string
  /** Curated avatar id; empty string falls back to the initials swatch. */
  avatarId: string
  /** Custom uploaded avatar as a data URL; takes precedence over `avatarId` when set. */
  avatarImage: string | null
  setName: (name: string) => void
  setBio: (bio: string) => void
  setAvatarId: (id: string) => void
  setAvatarImage: (image: string | null) => void
}

/** The local user profile, stored on this device only. */
export const useProfile = create<ProfileState>()(
  persist(
    (set) => ({
      name: '',
      bio: '',
      avatarId: '',
      avatarImage: null,

      setName: (name) => set({ name: clean(name, NAME_MAX) }),
      setBio: (bio) => set({ bio: clean(bio, BIO_MAX) }),
      setAvatarId: (avatarId) => set({ avatarId }),
      setAvatarImage: (avatarImage) => set({ avatarImage }),
    }),
    { name: STORAGE_KEY, version: 1 },
  ),
)

// Keep multiple tabs / the installed PWA in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) void useProfile.persist.rehydrate()
  })
}
