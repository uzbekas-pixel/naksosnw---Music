import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { PlusIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { presentTrackIds } from '@/lib/playlists'
import { useLikedTracks } from '@/store/likes'
import { useImportedTracks, useLibrary, useSavedTracks } from '@/store/library'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { QueueContext } from '@/data/types'
import { tCount, useT } from '@/lib/i18n'

const LIKED_CONTEXT: QueueContext = { type: 'liked' }

/** Stable empty list, so PlaylistCover's store selector keeps a stable reference. */
const NO_TRACK_IDS: string[] = []

/** A quiet uppercase section label with an optional "See all" link, shared by every shelf. */
function SectionHeading({ title, to }: { title: string; to?: string }) {
  const t = useT()
  const location = useLocation()
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="text-sm font-medium uppercase tracking-wider text-dim">{title}</h2>
      {to && (
        <Link to={to} state={{ from: location.pathname }} className="text-xs text-dim transition-colors hover:text-accent">
          {t('section.seeAll')}
        </Link>
      )}
    </div>
  )
}

export function AlbumsView() {
  const t = useT()
  const status = useLibrary((s) => s.status)
  const albums = useLibrary((s) => s.albums)
  const tracksById = useLibrary((s) => s.tracksById)
  const playlists = useUserPlaylists((s) => s.playlists)
  const saved = useSavedTracks()
  const imported = useImportedTracks()
  const liked = useLikedTracks()
  const navigate = useNavigate()
  const location = useLocation()
  const [creating, setCreating] = useState(false)

  return (
    <>
      <section className="space-y-12 pt-5">
        {/* Playlists — rendered unconditionally so the "+ New playlist" card never disappears. */}
        <div>
          <SectionHeading title={t('section.playlists')} />
          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
            {/* Pinned system playlist: audio files imported on this device. */}
            <li>
              <Link to="/imported" state={{ from: location.pathname }} className="group block">
                <div className="relative overflow-hidden rounded-sm transition-shadow duration-300 ease-out group-hover:shadow-[var(--shadow-float)]">
                  <PlaylistCover trackIds={imported.map((track) => track.id)} name="imported" className="aspect-square w-full" />
                  <span className="pointer-events-none absolute inset-0 rounded-sm border border-transparent transition-colors duration-300 group-hover:border-accent/60" />
                </div>
                <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{t('imported.title')}</p>
                <p className="tnum font-mono text-xs text-dim">{tCount('count.track', imported.length)}</p>
              </Link>
            </li>

            {/* Pinned system playlist: tracks saved to the library from search. */}
            <li>
              <Link to="/saved" state={{ from: location.pathname }} className="group block">
                <div className="relative overflow-hidden rounded-sm transition-shadow duration-300 ease-out group-hover:shadow-[var(--shadow-float)]">
                  <PlaylistCover trackIds={saved.map((track) => track.id)} name="saved" className="aspect-square w-full" />
                  <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-accent ring-1 ring-accent/30 backdrop-blur-md">
                    {t('saved.badge')}
                  </span>
                  <span className="pointer-events-none absolute inset-0 rounded-sm border border-transparent transition-colors duration-300 group-hover:border-accent/60" />
                </div>
                <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{t('saved.title')}</p>
                <p className="tnum font-mono text-xs text-dim">{tCount('count.track', saved.length)}</p>
              </Link>
            </li>

            {/* New playlist card */}
            <li>
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="group flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-sm border border-dashed border-line-strong text-dim transition-colors hover:border-accent/60 hover:text-accent"
              >
                <PlusIcon size={28} />
                <span className="text-xs">{t('playlist.new')}</span>
              </button>
            </li>

            {playlists.map((p) => (
              <li key={p.id}>
                <Link to={`/my-playlists/${p.id}`} state={{ from: location.pathname }} className="group block">
                  <div className="relative overflow-hidden rounded-sm transition-shadow duration-300 ease-out group-hover:shadow-[var(--shadow-float)]">
                    <PlaylistCover trackIds={p.trackIds} name={p.name} artwork={p.artwork} className="aspect-square w-full" />
                    <span className="pointer-events-none absolute inset-0 rounded-sm border border-transparent transition-colors duration-300 group-hover:border-accent/60" />
                  </div>
                  <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">
                    {p.name}
                  </p>
                  <p className="tnum font-mono text-xs text-dim">{tCount('count.track', presentTrackIds(p.trackIds, tracksById).length)}</p>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        {/* Albums — the full shelf, so albums are discoverable beyond the home screen. */}
        {albums.length > 0 && (
          <div>
            <SectionHeading title={t('section.albums')} />
            <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
              {albums.map((album) => (
                <li key={album.id}>
                  <Link to={`/albums/${album.id}`} state={{ from: location.pathname }} className="group block">
                    <div className="relative overflow-hidden rounded-sm transition-shadow duration-300 ease-out group-hover:shadow-[var(--shadow-float)]">
                      <PlaylistCover trackIds={NO_TRACK_IDS} name={album.title} artwork={album.artwork} className="aspect-square w-full" />
                      <span className="pointer-events-none absolute inset-0 rounded-sm border border-transparent transition-colors duration-300 group-hover:border-accent/60" />
                    </div>
                    <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{album.title}</p>
                    <p className="truncate text-xs text-dim">{album.artist}</p>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Liked tracks — a short preview with a "See all" link into the dedicated view. */}
        <div>
          <SectionHeading title={t('section.likedTracks')} to={liked.length > 5 ? '/liked' : undefined} />
          {status !== 'ready' ? (
            <p className="text-sm text-dim">
              {status === 'error' ? t('library.error.short') : t('library.loading')}
            </p>
          ) : liked.length === 0 ? (
            <p className="text-sm text-dim">{t('liked.empty.inline')}</p>
          ) : (
            <>
              <TrackListHeader label={t('count.liked', { n: liked.length })} tracks={liked} context={LIKED_CONTEXT} />
              <TrackList tracks={liked.slice(0, 5)} context={LIKED_CONTEXT} />
            </>
          )}
        </div>
      </section>

      {/* New playlist modal. z-[55]: above the drawer (z-[45]) and full-screen player (z-50), below the sheets (z-[60]). */}
      {creating && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('playlist.new')}
          className="animate-fade fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('action.close')}
            onClick={() => setCreating(false)}
            className="absolute inset-0"
          />
          <div className="backdrop-glass relative w-full max-w-sm rounded-md border border-line bg-raised p-5 pb-6 shadow-float">
            <p className="mb-4 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('playlist.new')}</p>
            <PlaylistNameForm
              stacked
              submitLabel={t('action.create')}
              onSubmit={(name) => {
                const id = useUserPlaylists.getState().create(name)
                setCreating(false)
                navigate(`/my-playlists/${id}`, { state: { from: location.pathname } })
              }}
              onCancel={() => setCreating(false)}
            />
          </div>
        </div>
      )}
    </>
  )
}
