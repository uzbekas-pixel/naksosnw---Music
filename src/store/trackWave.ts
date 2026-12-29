import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange, scopedKey } from '@/lib/accountScope'

interface TrackWaveState {
  /** True while the track wave keeps playback going with similar tracks. */
  active: boolean
  setActive: (active: boolean) => void
  toggle: () => void
}

const STORAGE_KEY = 'monolith:track-wave-v1'

/** Mobile Track Wave preference, saved per account scope on this device. */
export const useTrackWave = create<TrackWaveState>()(
  persist(
    (set) => ({
      active: false,
      setActive: (active) => set({ active }),
      toggle: () => set((s) => ({ active: !s.active })),
    }),
    { name: STORAGE_KEY, storage: createScopedStorage(() => localStorage), version: 1 },
  ),
)

onScopeChange(() => {
  useTrackWave.setState({ active: false })
  void useTrackWave.persist.rehydrate()
})

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === scopedKey(STORAGE_KEY)) void useTrackWave.persist.rehydrate()
  })
}
