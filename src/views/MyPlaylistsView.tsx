import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PlusIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { useUserPlaylists } from '@/store/userPlaylists'

export function MyPlaylistsView() {
  const playlists = useUserPlaylists((s) => s.playlists)
  const [creating, setCreating] = useState(false)
  const navigate = useNavigate()

  return (
    <section className="pt-5">
      <div className="flex items-center justify-between">
        <p className="tnum font-mono text-[11px] uppercase tracking-[0.18em] text-dim">
          {playlists.length} {playlists.length === 1 ? 'playlist' : 'playlists'}
        </p>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="hairline inline-flex h-8 items-center gap-2 rounded-sm px-3 text-xs text-fg transition-colors hover:bg-raised-2"
        >
          <PlusIcon size={14} />
          New playlist
        </button>
      </div>

      {creating && (
        <div className="mt-3">
          <PlaylistNameForm
            submitLabel="Create"
            onSubmit={(name) => {
              const id = useUserPlaylists.getState().create(name)
              navigate(`/my-playlists/${id}`)
            }}
            onCancel={() => setCreating(false)}
          />
        </div>
      )}

      {playlists.length === 0 && !creating ? (
        <EmptyState title="No playlists yet" body="Create one, then add tracks from the ⋯ menu on any track." />
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
          {playlists.map((p) => (
            <li key={p.id}>
              <Link to={`/my-playlists/${p.id}`} className="group block">
                <div className="relative overflow-hidden rounded-sm transition-shadow duration-300 ease-out group-hover:shadow-[var(--shadow-float)]">
                  <PlaylistCover trackIds={p.trackIds} name={p.name} className="aspect-square w-full" />
                  <span className="pointer-events-none absolute inset-0 rounded-sm border border-transparent transition-colors duration-300 group-hover:border-accent/60" />
                </div>
                <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{p.name}</p>
                <p className="tnum font-mono text-xs text-dim">
                  {p.trackIds.length} {p.trackIds.length === 1 ? 'track' : 'tracks'}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}