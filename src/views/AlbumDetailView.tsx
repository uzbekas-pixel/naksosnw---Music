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

export function AlbumDetailView() {
  const t = useT()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const albums = useLibrary((s) => s.albumsById)
  const status = useLibrary((s) => s.status)
  const getAlbumTracks = useLibrary((s) => s.getAlbumTracks)
  const playQueue = usePlayer((s) => s.playQueue)
  const shufflePlay = usePlayer((s) => s.shufflePlay)
  const [failedArtwork, setFailedArtwork] = useState<string | null>(null)

  const album = id ? albums[id] : null
  const tracks = album ? getAlbumTracks(album.id) : []

  // The album lookup is empty on the frame a cold start mounts this view, so an unfinished load
  // gets a spinner instead of the not-found state — which would otherwise flash before the data
  // arrives (and would be plain wrong for a perfectly valid album).
  if (!album) {
    if (status !== 'ready') {
      return (
        <section className="pt-5">
          <LibraryPending status={status} />
        </section>
      )
    }
    return <EmptyState title={t('album.notFound')} body={t('album.notFound.body')} />
  }

  const context: QueueContext = { type: 'album', id: album.id }

  const handlePlayAll = () => {
    if (tracks.length > 0) playQueue(tracks, 0, context)
  }

  const handleShuffle = () => {
    if (tracks.length > 0) shufflePlay(tracks, context)
  }

  return (
    <section className="pt-5">
      {/* Returns to the view the album was opened from (`location.state.from`) — Home's shelf, say —
          stepping back through history otherwise, so a deep link still lands somewhere sensible. */}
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
              {album.artwork && failedArtwork !== album.artwork ? (
                <img
                  src={imageSrc(album.artwork)}
                  alt={album.title}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover object-center"
                  onLoad={(event) => {
                    if (isProxyFailure(event.currentTarget, album.artwork)) setFailedArtwork(album.artwork ?? null)
                  }}
                  onError={() => setFailedArtwork(album.artwork ?? null)}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-dim">
                  <svg className="h-16 w-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <circle cx="8.5" cy="8.5" r="1.5" />
                    <path d="M21 15l-5-5L5 21" />
                  </svg>
                </div>
              )}
            </div>
          </div>

          {/* Metadata & Actions */}
          <div className="min-w-0 flex-1">
            <h1 className="break-words text-2xl font-medium text-fg sm:text-3xl">{album.title}</h1>
            <p className="mt-1 break-words text-sm text-dim">{album.artist}</p>
            {album.year && <p className="mt-1 text-xs text-dim">{album.year}</p>}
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
        <EmptyState title={t('tracks.empty.title')} body={t('album.noTracks')} />
      )}
    </section>
  )
}
