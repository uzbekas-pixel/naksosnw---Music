import { useCallback } from 'react'
import { usePlayer } from '@/store/player'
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
}

export function TrackList({ tracks, context, playlistId, onRemoveTrack }: TrackListProps) {
  const currentId = usePlayer((s) => s.current?.id ?? null)

  // Row body: select the track (if needed) and open the full-screen player.
  const handleOpen = useCallback(
    (index: number) => {
      const player = usePlayer.getState()
      if (player.current?.id !== tracks[index]?.id) player.playQueue(tracks, index, context)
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
      if (player.current?.id === tracks[index]?.id) player.togglePlay()
      else player.playQueue(tracks, index, context)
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
          />
        )
      })}
    </ul>
  )
}
