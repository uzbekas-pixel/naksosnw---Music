import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PlusIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { useLikedTracks } from '@/store/likes'
import { useLibrary } from '@/store/library'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { QueueContext } from '@/data/types'

const LIKED_CONTEXT: QueueContext = { type: 'liked' }

export function AlbumsView() {
  const status = useLibrary((s) => s.status)
  const playlists = useUserPlaylists((s) => s.playlists)
  const liked = useLikedTracks()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)

  if (status !== 'ready') {
    return (
      <section className="pt-5">
        <EmptyState
          title={status === 'error' ? "Couldn't load your library" : 'Loading library…'}
          body={status === 'error' ? 'Check that library.json exists and uses version 2.' : undefined}
        />
      </section>
    )
  }

  return (
    <>
      <section className="space-y-10 pt-5">
        {/* Playlists */}
        <div>
          <h2 className="mb-4 text-sm font-medium uppercase tracking-wider text-dim">Playlists</h2>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
            {/* New playlist card */}
            <li>
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="group flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-sm border border-dashed border-line-strong text-dim transition-colors hover:border-accent/60 hover:text-accent"
              >
                <PlusIcon size={28} />
                <span className="text-xs">New playlist</span>
              </button>
            </li>

            {playlists.map((p) => (
              <li key={p.id}>
                <Link to={`/my-playlists/${p.id}`} className="group block">
                  <div className="relative overflow-hidden rounded-sm transition-shadow duration-300 ease-out group-hover:shadow-[var(--shadow-float)]">
                    <PlaylistCover trackIds={p.trackIds} name={p.name} className="aspect-square w-full" />
                    <span className="pointer-events-none absolute inset-0 rounded-sm border border-transparent transition-colors duration-300 group-hover:border-accent/60" />
                  </div>
                  <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">
                    {p.name}
                  </p>
                  <p className="tnum font-mono text-xs text-dim">
                    {p.trackIds.length} {p.trackIds.length === 1 ? 'track' : 'tracks'}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        {/* Liked tracks */}
        <div>
          <h2 className="mb-4 text-sm font-medium uppercase tracking-wider text-dim">Liked tracks</h2>
          {liked.length === 0 ? (
            <p className="text-sm text-dim">No liked tracks yet. Tap the heart on any track to save it here.</p>
          ) : (
            <>
              <TrackListHeader label={`${liked.length} liked`} tracks={liked} context={LIKED_CONTEXT} />
              <TrackList tracks={liked} context={LIKED_CONTEXT} />
            </>
          )}
        </div>
      </section>

      {/* New playlist modal */}
      {creating && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="New playlist"
          onClick={() => setCreating(false)}
          className="animate-fade fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-md border border-line bg-raised p-4 shadow-2xl"
          >
            <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">New playlist</p>
            <PlaylistNameForm
              submitLabel="Create"
              onSubmit={(name) => {
                const id = useUserPlaylists.getState().create(name)
                setCreating(false)
                navigate(`/my-playlists/${id}`)
              }}
              onCancel={() => setCreating(false)}
            />
          </div>
        </div>
      )}
    </>
  )
}
