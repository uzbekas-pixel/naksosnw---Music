import { useParams } from 'react-router-dom'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { PlayIcon, ShuffleIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import type { QueueContext } from '@/data/types'

export function PlaylistDetailView() {
  const { id } = useParams<{ id: string }>()
  const playlists = useLibrary((s) => s.playlistsById)
  const getPlaylistTracks = useLibrary((s) => s.getPlaylistTracks)
  const playQueue = usePlayer((s) => s.playQueue)
  const shufflePlay = usePlayer((s) => s.shufflePlay)

  const playlist = id ? playlists[id] : null
  const tracks = playlist ? getPlaylistTracks(playlist.id) : []

  if (!playlist) {
    return <EmptyState title="Playlist not found" body="The playlist you're looking for doesn't exist." />
  }

  const context: QueueContext = { type: 'playlist', id: playlist.id }

  const handlePlayAll = () => {
    if (tracks.length > 0) playQueue(tracks, 0, context)
  }

  const handleShuffle = () => {
    if (tracks.length > 0) shufflePlay(tracks, context)
  }

  return (
    <section className="pt-5">
      <div className="px-4 mb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:gap-6">
          {/* Artwork */}
          <div className="shrink-0">
            <div className="h-48 w-48 overflow-hidden rounded-sm bg-elevated border border-line sm:h-56 sm:w-56">
              {playlist.artwork ? (
                <img
                  src={playlist.artwork}
                  alt={playlist.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-dim">
                  <svg className="h-16 w-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                    <path d="M9 18V5l12-2v13" />
                    <circle cx="6" cy="18" r="3" />
                    <circle cx="18" cy="16" r="3" />
                  </svg>
                </div>
              )}
            </div>
          </div>

          {/* Metadata & Actions */}
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-medium text-fg sm:text-3xl">{playlist.name}</h1>
            {playlist.description && <p className="mt-1 text-sm text-dim">{playlist.description}</p>}
            <p className="mt-2 text-xs text-dim">{tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}</p>

            <div className="mt-4 flex gap-2">
              <IconButton
                label="Play all"
                size="lg"
                onClick={handlePlayAll}
                disabled={tracks.length === 0}
              >
                <PlayIcon size={24} />
              </IconButton>
              <IconButton
                label="Shuffle"
                size="lg"
                onClick={handleShuffle}
                disabled={tracks.length === 0}
              >
                <ShuffleIcon size={24} />
              </IconButton>
            </div>
          </div>
        </div>
      </div>

      {tracks.length > 0 ? (
        <>
          <TrackListHeader
            label={`${tracks.length} tracks`}
            tracks={tracks}
            context={context}
          />
          <TrackList tracks={tracks} context={context} />
        </>
      ) : (
        <EmptyState title="No tracks" body="This playlist has no tracks yet." />
      )}
    </section>
  )
}
