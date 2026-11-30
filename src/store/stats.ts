import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Track } from '@/data/types'

export interface TrackStat {
  /** Captured so the "most played" entry still reads correctly if the track is later removed. */
  title: string
  artist: string
  plays: number
  /** Epoch ms of the last play, used by the "Recently played" smart playlist. */
  lastPlayedAt: number
}

/** Keeps the localStorage payload bounded on very large libraries. */
const MAX_TRACKS = 500

interface StatsState {
  /** Seconds actually listened (sampled while audio plays), not wall-clock time. */
  seconds: number
  /** Total number of track starts. */
  plays: number
  /** Per-track play counts, keyed by track id. */
  tracks: Record<string, TrackStat>
  /** Play counts per artist name. */
  artists: Record<string, number>
  addSeconds: (seconds: number) => void
  recordPlay: (track: Track) => void
  reset: () => void
}

/** Local listening metrics ("naksosnw - Music Wrapped"), persisted on this device only. */
export const useStats = create<StatsState>()(
  persist(
    (set) => ({
      seconds: 0,
      plays: 0,
      tracks: {},
      artists: {},

      addSeconds: (seconds) => {
        if (!Number.isFinite(seconds) || seconds <= 0) return
        set((s) => ({ seconds: s.seconds + seconds }))
      },

      recordPlay: (track) =>
        set((s) => {
          const prev = s.tracks[track.id]
          const tracks: Record<string, TrackStat> = {
            ...s.tracks,
            [track.id]: {
              title: track.title,
              artist: track.artist,
              plays: (prev?.plays ?? 0) + 1,
              lastPlayedAt: Date.now(),
            },
          }
          const ids = Object.keys(tracks)
          if (ids.length > MAX_TRACKS) {
            ids
              .sort((a, b) => tracks[a].plays - tracks[b].plays)
              .slice(0, ids.length - MAX_TRACKS)
              .forEach((id) => delete tracks[id])
          }
          return {
            plays: s.plays + 1,
            tracks,
            artists: { ...s.artists, [track.artist]: (s.artists[track.artist] ?? 0) + 1 },
          }
        }),

      reset: () => set({ seconds: 0, plays: 0, tracks: {}, artists: {} }),
    }),
    { name: 'monolith:stats', version: 1 },
  ),
)
