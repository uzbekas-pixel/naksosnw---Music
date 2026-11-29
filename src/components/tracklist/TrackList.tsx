import { useCallback } from 'react'
import { usePlayer } from '@/store/player'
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

  const handlePlay = useCallback(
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
            onPlay={handlePlay}
            playlistId={playlistId}
            onRemove={onRemoveTrack}
          />
        )
      })}
    </ul>
  )
}