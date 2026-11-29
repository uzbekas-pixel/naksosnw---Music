import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BackIcon, PencilIcon, TrashIcon } from '@/components/icons-extra'
import { PlayIcon, ShuffleIcon } from '@/components/icons'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { useDurations } from '@/store/durations'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { QueueContext, Track } from '@/data/types'

function formatTotal(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} hr ${m} min` : `${h} hr`
}

export function MyPlaylistView() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const status = useLibrary((s) => s.status)
  const tracksById = useLibrary((s) => s.tracksById)
  const playlist = useUserPlaylists((s) => s.playlists.find((p) => p.id === id))
  const measured = useDurations((s) => s.bySrc)
  const [renaming, setRenaming] = useState(false)

  const tracks = useMemo(
    () => (playlist?.trackIds ?? []).map((tid) => tracksById[tid]).filter((t): t is Track => Boolean(t)),
    [playlist, tracksById],
  )
  const context = useMemo<QueueContext>(() => ({ type: 'playlist', id }), [id])
  const totalSeconds = useMemo(() => {
    let sum = 0
    for (const t of tracks) {
      const d = measured[t.src] ?? t.duration
      if (!d) return 0 // unknown length somewhere: don't show a wrong total
      sum += d
    }
    return sum
  }, [tracks, measured])

  if (!playlist) {
    return (
      <section className="pt-5">
        <EmptyState title={status === 'ready' ? 'Playlist not found' : 'Loading…'} />
        <Link to="/my-playlists" className="text-sm text-accent">Back to playlists</Link>
      </section>
    )
  }

  const play = () => {
    usePlayer.setState({ shuffle: false }) // "Play" means in order
    usePlayer.getState().playQueue(tracks, 0, context)
  }

  const meta = [`${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}`, totalSeconds > 0 ? formatTotal(totalSeconds) : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <section className="pt-5">
      <Link to="/my-playlists" className="inline-flex items-center gap-2 text-sm text-dim hover:text-fg">
        <BackIcon size={16} />
        Playlists
      </Link>

      <div className="mt-5 flex flex-col gap-6 sm:flex-row sm:items-end">
        <PlaylistCover trackIds={playlist.trackIds} name={playlist.name} className="h-44 w-44 shrink-0 sm:h-52 sm:w-52" />
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim">Playlist</p>
          {renaming ? (
            <div className="mt-2 max-w-sm">
              <PlaylistNameForm
                initial={playlist.name}
                submitLabel="Save"
                onSubmit={(name) => {
                  useUserPlaylists.getState().rename(playlist.id, name)
                  setRenaming(false)
                }}
                onCancel={() => setRenaming(false)}
              />
            </div>
          ) : (
            <h2 className="mt-1 break-words text-3xl font-semibold text-fg">{playlist.name}</h2>
          )}
          <p className="tnum mt-1 font-mono text-xs text-dim">{meta}</p>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={play}
              className="inline-flex h-10 items-center gap-2 rounded-sm bg-accent px-4 text-sm font-medium text-[var(--color-base)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <PlayIcon size={16} />
              Play
            </button>
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => usePlayer.getState().shufflePlay(tracks, context)}
              className="hairline inline-flex h-10 items-center gap-2 rounded-sm px-4 text-sm text-fg transition-colors hover:bg-raised-2 disabled:opacity-40"
            >
              <ShuffleIcon size={16} />
              Shuffle
            </button>
            <button
              type="button"
              aria-label="Rename playlist"
              title="Rename"
              onClick={() => setRenaming(true)}
              className="hairline grid h-10 w-10 place-items-center rounded-sm text-dim transition-colors hover:text-fg"
            >
              <PencilIcon size={16} />
            </button>
            <button
              type="button"
              aria-label="Delete playlist"
              title="Delete"
              onClick={() => {
                if (window.confirm(`Delete “${playlist.name}”? The tracks themselves stay in your library.`)) {
                  useUserPlaylists.getState().remove(playlist.id)
                  navigate('/my-playlists', { replace: true })
                }
              }}
              className="hairline grid h-10 w-10 place-items-center rounded-sm text-dim transition-colors hover:text-fg"
            >
              <TrashIcon size={16} />
            </button>
          </div>
        </div>
      </div>

      <div className="mt-6">
        {tracks.length === 0 ? (
          <EmptyState title="This playlist is empty" body="Open the ⋯ menu on any track and choose “Add to playlist”." />
        ) : (
          <TrackList tracks={tracks} context={context} playlistId={playlist.id} />
        )}
      </div>
    </section>
  )
}