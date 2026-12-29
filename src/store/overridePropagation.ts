import { applyOverride, onOverridesChange } from '@/services/trackOverrides'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useSearchHistory } from '@/store/searchHistory'
import { useOnlineSearch } from '@/store/search'
import type { Track } from '@/data/types'

/**
 * Track edits (title / artist / cover) live in the override layer, but several stores keep their own
 * snapshots of track objects: the active player queue, the persisted queue snapshot, listening
 * history, search history and the online search results. Without this sync they would keep showing
 * the old metadata after an admin edit until the page was reloaded (or for ever, for saved rows).
 *
 * Runs once at startup, after the stores exist. The library listener refreshes `tracksById` first,
 * so every snapshot is replaced with the canonical derived track when it exists.
 */
let started = false

export function startOverridePropagation(): void {
  if (started) return
  started = true

  const sync = () => {
    const byId = useLibrary.getState().tracksById
    const resolve = (track: Track): Track => byId[track.id] ?? applyOverride(track)

    // Active queue and current track: updates the player UI and Media Session, and the persist
    // middleware rewrites the stored queue snapshot with the new metadata.
    const player = usePlayer.getState()
    const current = player.current ? resolve(player.current) : null
    const queue = player.queue.map(resolve)
    const queueChanged = queue.length !== player.queue.length || queue.some((track, i) => track !== player.queue[i])
    const currentChanged = current !== null && (player.current === null || current.id !== player.current.id || current !== player.current)
    if (queueChanged || currentChanged) usePlayer.setState({ queue, current })

    // Session listening history and saved search history keep track snapshots of their own.
    useHistory.setState((state) => {
      const entries = state.entries.map((entry) => {
        const track = resolve(entry.track)
        return track === entry.track ? entry : { ...entry, track }
      })
      return entries.some((entry, i) => entry !== state.entries[i]) ? { entries } : state
    })
    useSearchHistory.setState((state) => {
      const entries = state.entries.map(resolve)
      return entries.some((entry, i) => entry !== state.entries[i]) ? { entries } : state
    })
    useOnlineSearch.setState((state) => {
      const results = state.results.map(resolve)
      return results.some((track, i) => track !== state.results[i]) ? { results } : state
    })
  }

  onOverridesChange(sync)
  sync()
}
