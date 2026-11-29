import { useMemo } from 'react'
import type { TKey } from '@/lib/i18n'
import { useLikes } from '@/store/likes'
import { useLibrary } from '@/store/library'
import { useStats } from '@/store/stats'
import type { Track } from '@/data/types'

/** Auto-generated playlists, kept separate from user-created ones. */
export type SmartPlaylistId = 'top' | 'favorites' | 'recent'

/** Order shown in the UI. */
export const SMART_PLAYLIST_IDS: readonly SmartPlaylistId[] = ['top', 'favorites', 'recent']

/** Playlists that grow with your habits are capped so the lists stay focused. */
const MAX_TRACKS = 50

export const SMART_PLAYLIST_TITLE: Record<SmartPlaylistId, TKey> = {
  top: 'smart.top',
  favorites: 'smart.favorites',
  recent: 'smart.recent',
}

export const SMART_PLAYLIST_HINT: Record<SmartPlaylistId, TKey> = {
  top: 'smart.topHint',
  favorites: 'smart.favoritesHint',
  recent: 'smart.recentHint',
}

export const SMART_PLAYLIST_EMPTY: Record<SmartPlaylistId, TKey> = {
  top: 'smart.empty.top',
  favorites: 'smart.empty.favorites',
  recent: 'smart.empty.recent',
}

export function isSmartPlaylistId(id: string): id is SmartPlaylistId {
  return (SMART_PLAYLIST_IDS as readonly string[]).includes(id)
}

/** Tracks of a smart playlist, derived live from likes and play history (missing ids skipped). */
export function useSmartPlaylist(id: SmartPlaylistId): Track[] {
  const byId = useLibrary((s) => s.tracksById)
  const stats = useStats((s) => s.tracks)
  const likedAt = useLikes((s) => s.likedAt)

  return useMemo(() => {
    const pick = (ids: string[]) =>
      ids.map((tid) => byId[tid]).filter((t): t is Track => Boolean(t))

    if (id === 'favorites') {
      const ids = Object.entries(likedAt)
        .sort((a, b) => b[1] - a[1])
        .map(([tid]) => tid)
      return pick(ids)
    }

    const entries = Object.entries(stats)
    if (id === 'recent') {
      const ids = entries
        .filter(([, s]) => s.lastPlayedAt > 0)
        .sort((a, b) => b[1].lastPlayedAt - a[1].lastPlayedAt)
        .map(([tid]) => tid)
      return pick(ids).slice(0, MAX_TRACKS)
    }

    // 'top' — most played first.
    const ids = entries
      .slice()
      .sort((a, b) => b[1].plays - a[1].plays)
      .map(([tid]) => tid)
    return pick(ids).slice(0, MAX_TRACKS)
  }, [id, byId, stats, likedAt])
}
