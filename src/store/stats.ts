import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange } from '@/lib/accountScope'
import type { Track } from '@/data/types'

export interface TrackStat {
  /** Captured so the "most played" entry still reads correctly if the track is later removed. */
  title: string
  artist: string
  plays: number
  /** Epoch ms of the last play, used by the "Recently played" smart playlist. */
  lastPlayedAt: number
}

/** Aggregated listening for one calendar month — the unit the monthly / yearly Wrapped views sum. */
export interface PeriodStat {
  /** Seconds actually listened during the period. */
  seconds: number
  /** Track starts during the period. */
  plays: number
  /** Per-track play counts for the period. */
  tracks: Record<string, TrackStat>
  /** Play counts per artist name for the period. */
  artists: Record<string, number>
}

/** Keeps the localStorage payload bounded on very large libraries. */
const MAX_TRACKS = 500
/** Per-month track cap — a fraction of the lifetime map, so history cannot balloon it. */
const MAX_PERIOD_TRACKS = 250
/** Monthly buckets kept; 24 covers the current and the previous calendar year in full. */
const MAX_MONTHS = 24

/** `YYYY-MM` key for a timestamp — the month bucket a play or listening second belongs to. */
export function monthKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Merge a play into a per-track map, dropping the lowest counts once past `cap`. */
function addPlay(map: Record<string, TrackStat>, track: Track, cap: number): Record<string, TrackStat> {
  const prev = map[track.id]
  const next: Record<string, TrackStat> = {
    ...map,
    [track.id]: {
      title: track.title,
      artist: track.artist,
      plays: (prev?.plays ?? 0) + 1,
      lastPlayedAt: Date.now(),
    },
  }
  const ids = Object.keys(next)
  if (ids.length > cap) {
    ids
      .sort((a, b) => next[a].plays - next[b].plays)
      .slice(0, ids.length - cap)
      .forEach((id) => delete next[id])
  }
  return next
}

/** Keep only the `MAX_MONTHS` most recent buckets (mutates the passed — already fresh — object). */
function pruneMonths(months: Record<string, PeriodStat>): Record<string, PeriodStat> {
  const keys = Object.keys(months)
  if (keys.length <= MAX_MONTHS) return months
  keys
    .sort()
    .slice(0, keys.length - MAX_MONTHS)
    .forEach((key) => delete months[key])
  return months
}

const emptyPeriod = (): PeriodStat => ({ seconds: 0, plays: 0, tracks: {}, artists: {} })

interface StatsState {
  /** Seconds actually listened (sampled while audio plays), not wall-clock time. */
  seconds: number
  /** Total number of track starts. */
  plays: number
  /** Per-track play counts, keyed by track id. */
  tracks: Record<string, TrackStat>
  /** Play counts per artist name. */
  artists: Record<string, number>
  /** Per-month aggregates keyed `YYYY-MM`, backing the monthly / yearly Wrapped views. */
  months: Record<string, PeriodStat>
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
      months: {},

      addSeconds: (seconds) => {
        if (!Number.isFinite(seconds) || seconds <= 0) return
        set((s) => {
          const key = monthKey(Date.now())
          const month = s.months[key] ?? emptyPeriod()
          return {
            seconds: s.seconds + seconds,
            months: { ...s.months, [key]: { ...month, seconds: month.seconds + seconds } },
          }
        })
      },

      recordPlay: (track) =>
        set((s) => {
          const key = monthKey(Date.now())
          const month = s.months[key] ?? emptyPeriod()
          return {
            plays: s.plays + 1,
            tracks: addPlay(s.tracks, track, MAX_TRACKS),
            artists: { ...s.artists, [track.artist]: (s.artists[track.artist] ?? 0) + 1 },
            months: pruneMonths({
              ...s.months,
              [key]: {
                seconds: month.seconds,
                plays: month.plays + 1,
                tracks: addPlay(month.tracks, track, MAX_PERIOD_TRACKS),
                artists: { ...month.artists, [track.artist]: (month.artists[track.artist] ?? 0) + 1 },
              },
            }),
          }
        }),

      reset: () => set({ seconds: 0, plays: 0, tracks: {}, artists: {}, months: {} }),
    }),
    { name: 'monolith:stats', storage: createScopedStorage(() => localStorage), version: 1 },
  ),
)

// Listening metrics belong to one account: reset and load the new account's stats on a switch.
onScopeChange(() => {
  useStats.getState().reset()
  void useStats.persist.rehydrate()
})
