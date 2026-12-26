import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange } from '@/lib/accountScope'
import { normalizeArtist } from '@/services/trackMetadata'
import type { Track } from '@/data/types'

const STORAGE_KEY = 'monolith:artist-onboarding-v1'

/** Comparison key so "Ozoda" and "ozoda" never count as two different artists. */
function selectionKey(name: string): string {
  const key = name.trim()
  return normalizeArtist(key) || key.toLocaleLowerCase()
}

interface ArtistOnboardingState {
  /** Artists the user picked during onboarding; kept so the starter wave can be rebuilt later. */
  selected: string[]
  /** True once the user completed OR skipped artist onboarding, so first-run detection stays quiet. */
  completed: boolean
  /** Starter tracks fetched from the chosen artists for the current selection. */
  seedTracks: Track[]
  /** Key of the selection that produced `seedTracks`. */
  seedKey: string
  /** Whether the onboarding modal is currently showing. Not persisted. */
  open: boolean
  /** True when the modal was opened by an empty-library Smart Wave click. */
  launchAfterPick: boolean
  toggleArtist: (name: string) => void
  setSelected: (names: string[]) => void
  openOnboarding: (options?: { launch?: boolean }) => void
  closeOnboarding: () => void
  completeOnboarding: (artists: string[], seedTracks: Track[], seedKey: string) => void
  setSeedTracks: (seedKey: string, tracks: Track[]) => void
  skipOnboarding: () => void
}

export const useArtistOnboarding = create<ArtistOnboardingState>()(
  persist(
    (set, get) => ({
      selected: [],
      completed: false,
      seedTracks: [],
      seedKey: '',
      open: false,
      launchAfterPick: false,

      toggleArtist: (name) => {
        const key = name.trim()
        if (!key) return
        const wanted = selectionKey(key)
        const selected = get().selected
        const exists = selected.some((item) => selectionKey(item) === wanted)
        set({
          selected: exists ? selected.filter((item) => selectionKey(item) !== wanted) : [...selected, key],
        })
      },

      setSelected: (names) => {
        const seen = new Set<string>()
        const selected: string[] = []
        for (const raw of names) {
          const name = raw.trim()
          if (!name) continue
          const key = selectionKey(name)
          if (seen.has(key)) continue
          seen.add(key)
          selected.push(name)
        }
        set({ selected })
      },

      openOnboarding: (options) => set({ open: true, launchAfterPick: Boolean(options?.launch) }),
      closeOnboarding: () => set({ open: false, launchAfterPick: false }),

      completeOnboarding: (artists, seedTracks, seedKey) =>
        set({
          selected: [...artists],
          completed: true,
          seedTracks,
          seedKey,
          open: false,
          launchAfterPick: false,
        }),

      setSeedTracks: (seedKey, tracks) => set({ seedTracks: tracks, seedKey }),

      skipOnboarding: () => set({ completed: true, open: false, launchAfterPick: false }),
    }),
    {
      name: STORAGE_KEY,
      storage: createScopedStorage(() => localStorage),
      version: 1,
      partialize: (state) => ({ selected: state.selected, completed: state.completed }) as ArtistOnboardingState,
    },
  ),
)

// Per-account data: drop the in-memory choices and load the next account's own onboarding state.
onScopeChange(() => {
  useArtistOnboarding.setState({
    selected: [],
    completed: false,
    seedTracks: [],
    seedKey: '',
    open: false,
    launchAfterPick: false,
  })
  void useArtistOnboarding.persist.rehydrate()
})
