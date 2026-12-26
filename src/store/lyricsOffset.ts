import { create } from 'zustand'
import { onScopeChange } from '@/lib/accountScope'
import { readTrackSyncOffset, writeTrackSyncOffset } from '@/services/lyrics'

interface LyricsOffsetState {
  /** Track whose saved offset is currently loaded in memory. */
  trackId: string | null
  /** Manual sync offset for `trackId` in seconds (positive delays the lyrics). */
  offset: number
  /** Read the persisted offset for a track once (no-op when already loaded). */
  load: (trackId: string | null) => void
  /** Add a delta to a track's offset, persist it and update every subscribed view. */
  nudge: (trackId: string, delta: number) => void
  /** Reset a track's offset back to 0. */
  reset: (trackId: string) => void
}

/**
 * Shared per-track lyrics sync offset. The offset control lives in the player controls area while
 * the lyrics panel reads the same value, so changing it updates the highlight immediately without
 * any overlay on the lyrics lines. Persistence stays per account via the lyrics service.
 */
export const useLyricsOffset = create<LyricsOffsetState>((set, get) => ({
  trackId: null,
  offset: 0,

  load: (trackId) => {
    if (trackId === get().trackId) return
    set({ trackId, offset: trackId ? readTrackSyncOffset(trackId) : 0 })
  },

  nudge: (trackId, delta) => {
    const current = get().trackId === trackId ? get().offset : readTrackSyncOffset(trackId)
    set({ trackId, offset: writeTrackSyncOffset(trackId, current + delta) })
  },

  reset: (trackId) => {
    set({ trackId, offset: writeTrackSyncOffset(trackId, 0) })
  },
}))

// Account switch: reload the active track's offset for the new account (or guest).
onScopeChange(() => {
  const trackId = useLyricsOffset.getState().trackId
  useLyricsOffset.setState({ offset: trackId ? readTrackSyncOffset(trackId) : 0 })
})
