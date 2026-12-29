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
      <div className="flex items-center justify-between gap-3">
        <p className="tnum font-mono text-[11px] uppercase tracking-[0.18em] text-dim">
          {tCount('count.playlist', playlists.length)}
        </p>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex h-9 items-center gap-2 rounded-full border border-accent/25 bg-accent/10 px-4 text-xs font-medium text-accent transition-colors hover:border-accent/45 hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
        >
          <PlusIcon size={14} />
          {t('playlist.new')}
        </button>
      </div>

      {creating && (
        <div className="mt-4 rounded-2xl border border-line/70 bg-raised/55 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_18px_50px_-34px_rgba(0,0,0,0.9)] backdrop-blur-md sm:p-5">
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
        <EmptyState
          icon={<PlusIcon size={20} />}
          title={t('playlists.empty.title')}
          body={t('playlists.empty.body')}
          action={
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              <PlusIcon size={15} />
              {t('playlist.new')}
            </button>
          }
        />
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
          {playlists.map((p) => (
            <li key={p.id} className="min-w-0">
              <Link to={`/my-playlists/${p.id}`} state={{ from: location.pathname }} className="group block min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80">
                <div className="hairline rounded-2xl bg-raised/50 p-2 backdrop-blur-sm transition-[border-color,background-color,box-shadow] duration-200 ease-out group-hover:border-accent/45 group-hover:bg-raised-2/70 group-hover:shadow-float motion-reduce:transition-none">
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl">
                    <PlaylistCover trackIds={p.trackIds} name={p.name} artwork={p.artwork} className="h-full w-full" />
                    <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-white/[0.06] transition-colors duration-200 group-hover:ring-accent/30" />
                  </div>
                  <div className="min-w-0 px-1 pb-1 pt-2.5">
                    <p className="truncate text-sm font-medium leading-snug text-fg transition-colors group-hover:text-accent">{p.name}</p>
                    <p className="tnum mt-0.5 truncate font-mono text-xs text-dim">
                      {tCount('count.track', presentTrackIds(p.trackIds, tracksById).length)}
                    </p>
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}