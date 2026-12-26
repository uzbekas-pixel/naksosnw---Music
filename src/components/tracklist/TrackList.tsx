import { useCallback } from 'react'
import { usePlayer } from '@/store/player'
import { useSearchHistory } from '@/store/searchHistory'
import { useUi } from '@/store/ui'
import type { QueueContext, Track } from '@/data/types'
import { TrackRow } from './TrackRow'

interface TrackListProps {
  tracks: Track[]
  /** Must be referentially stable (memoize it in the view) so rows can stay memoized. */
  context: QueueContext
  /** [5] set for user playlists: enables "Remove from this playlist" in the row menu */
  playlistId?: string
  /** Set for user playlists: shows a per-row remove button. Keep it referentially stable. */
  onRemoveTrack?: (trackId: string) => void
  /** Set for user playlists: enables up / down reorder buttons on each row. Keep it stable. */
  onMoveTrack?: (trackId: string, direction: -1 | 1) => void
}

export function TrackList({ tracks, context, playlistId, onRemoveTrack, onMoveTrack }: TrackListProps) {
  const currentId = usePlayer((s) => s.current?.id ?? null)

  // Row body: select the track (if needed) and open the full-screen player.
  const handleOpen = useCallback(
    (index: number) => {
      const player = usePlayer.getState()
      const pick = tracks[index]
      if (player.current?.id !== pick?.id && pick) {
        // A click inside the search results is the explicit pick that Search History records.
        if (context.type === 'search') useSearchHistory.getState().add(pick)
        player.playQueue(tracks, index, context)
      }
      // Dismiss the library drawer (if it is what hosted the row) so it does not cover the player.
      useUi.getState().closeLibrary()
      useUi.getState().openNowPlaying()
    },
    [tracks, context],
  )

  // Cover-art overlay: instant play/pause without leaving the list.
  const handleToggle = useCallback(
    (index: number) => {
      const player = usePlayer.getState()
      // Clicking the current track toggles play/pause instead of restarting it.
      const pick = tracks[index]
      if (player.current?.id === pick?.id) player.togglePlay()
      else if (pick) {
        if (context.type === 'search') useSearchHistory.getState().add(pick)
        player.playQueue(tracks, index, context)
      }
    },
    [tracks, context],
  )

  return (
    <ul>
      {tracks.map((track, i) => {
        const isCurrent = track.id === currentId
        return (
          <TrackRow
            key={track.id}
            track={track}
            index={i}
            isCurrent={isCurrent}
            onOpen={handleOpen}
            onToggle={handleToggle}
            playlistId={playlistId}
            onRemove={onRemoveTrack}
            onMoveTrack={onMoveTrack}
            canMoveUp={i > 0}
            canMoveDown={i < tracks.length - 1}
          />
        )
      })}
    </ul>
  )
}
