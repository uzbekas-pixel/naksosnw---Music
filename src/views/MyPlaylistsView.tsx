import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { PlusIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { presentTrackIds } from '@/lib/playlists'
import { useLibrary } from '@/store/library'
import { useUserPlaylists } from '@/store/userPlaylists'
import { tCount, useT } from '@/lib/i18n'

export function MyPlaylistsView() {
  const t = useT()
  const playlists = useUserPlaylists((s) => s.playlists)
  const tracksById = useLibrary((s) => s.tracksById)
  const [creating, setCreating] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()

  return (
    <section className="pt-5">
      <div className="flex items-center justify-between">
        <p className="tnum font-mono text-[11px] uppercase tracking-[0.18em] text-dim">
          {tCount('count.playlist', playlists.length)}
        </p>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="hairline inline-flex h-8 items-center gap-2 rounded-sm px-3 text-xs text-fg transition-colors hover:bg-raised-2"
        >
          <PlusIcon size={14} />
          {t('playlist.new')}
        </button>
      </div>

      {creating && (
        <div className="mt-3">
          <PlaylistNameForm
            submitLabel={t('action.create')}
            onSubmit={(name) => {
              const id = useUserPlaylists.getState().create(name)
              navigate(`/my-playlists/${id}`, { state: { from: location.pathname } })
            }}
            onCancel={() => setCreating(false)}
          />
        </div>
      )}

      {playlists.length === 0 && !creating ? (
        <EmptyState title={t('playlists.empty.title')} body={t('playlists.empty.body')} />
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
          {playlists.map((p) => (
            <li key={p.id}>
              <Link to={`/my-playlists/${p.id}`} state={{ from: location.pathname }} className="group block">
                <div className="relative overflow-hidden rounded-sm transition-shadow duration-300 ease-out group-hover:shadow-[var(--shadow-float)]">
                  <PlaylistCover trackIds={p.trackIds} name={p.name} artwork={p.artwork} className="aspect-square w-full" />
                  <span className="pointer-events-none absolute inset-0 rounded-sm border border-transparent transition-colors duration-300 group-hover:border-accent/60" />
                </div>
                <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{p.name}</p>
                <p className="tnum font-mono text-xs text-dim">{tCount('count.track', presentTrackIds(p.trackIds, tracksById).length)}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}