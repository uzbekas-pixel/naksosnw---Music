import { useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { tCount, useT } from '@/lib/i18n'
import { navigateBack } from '@/lib/nav'
import { BackIcon } from '@/components/icons-extra'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { PlayIcon, ShuffleIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import type { QueueContext } from '@/data/types'

export function PlaylistDetailView() {
  const t = useT()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const playlists = useLibrary((s) => s.playlistsById)
  const status = useLibrary((s) => s.status)
  const getPlaylistTracks = useLibrary((s) => s.getPlaylistTracks)
  const playQueue = usePlayer((s) => s.playQueue)
  const shufflePlay = usePlayer((s) => s.shufflePlay)
  const [failedArtwork, setFailedArtwork] = useState<string | null>(null)

  const playlist = id ? playlists[id] : null
  const tracks = playlist ? getPlaylistTracks(playlist.id) : []

  // Same first-frame hazard as the album detail: the lookup table is empty until library.json
  // resolves, so an unfinished load shows a spinner rather than a not-found flash.
  if (!playlist) {
    if (status !== 'ready') {
      return (
        <section className="pt-5">
          <LibraryPending status={status} />
        </section>
      )
    }
    return <EmptyState title={t('playlist.notFound')} body={t('playlist.notFound.body')} />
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
      {/* Returns to the view the playlist was opened from (`location.state.from`), stepping back
          through history otherwise; the Albums tab is the fallback when there is no earlier view. */}
      <button
        type="button"
        onClick={() => navigateBack(navigate, location, '/albums')}
        className="inline-flex items-center gap-2 text-sm text-dim hover:text-fg"
      >
        <BackIcon size={16} />
        {t('action.back')}
      </button>

      <div className="mt-5 px-4 mb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:gap-6">
          {/* Artwork */}
          <div className="shrink-0">
            <div className="h-48 w-48 overflow-hidden rounded-sm bg-raised border border-line sm:h-56 sm:w-56">
              {playlist.artwork && failedArtwork !== playlist.artwork ? (
                <img
                  src={imageSrc(playlist.artwork)}
                  alt={playlist.name}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover object-center"
                  onLoad={(event) => {
                    if (isProxyFailure(event.currentTarget, playlist.artwork)) setFailedArtwork(playlist.artwork ?? null)
                  }}
                  onError={() => setFailedArtwork(playlist.artwork ?? null)}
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
            <h1 className="break-words text-2xl font-medium text-fg sm:text-3xl">{playlist.name}</h1>
            {playlist.description && <p className="mt-1 break-words text-sm text-dim">{playlist.description}</p>}
            <p className="mt-2 text-xs text-dim">{tCount('count.track', tracks.length)}</p>

            <div className="mt-4 flex gap-2">
              <IconButton
                label={t('action.playAll')}
                size="lg"
                onClick={handlePlayAll}
                disabled={tracks.length === 0}
              >
                <PlayIcon size={24} />
              </IconButton>
              <IconButton
                label={t('action.shuffle')}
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
            label={tCount('count.track', tracks.length)}
            tracks={tracks}
            context={context}
          />
          <TrackList tracks={tracks} context={context} />
        </>
      ) : (
        <EmptyState title={t('tracks.empty.title')} body={t('playlist.noTracks')} />
      )}
    </section>
  )
}
