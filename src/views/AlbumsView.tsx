import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CloseIcon, HeartIcon } from '@/components/icons'
import { PlusIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { EmptyState } from '@/components/tracklist/EmptyState'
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
      <h2 className="flex min-w-0 items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-dim">
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80" />
        <span className="truncate">{title}</span>
      </h2>
      {to && (
        <Link
          to={to}
          state={{ from: location.pathname }}
          className="shrink-0 rounded-full px-2 py-1 text-xs text-dim transition-colors hover:bg-fg/[0.05] hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
        >
          {t('section.seeAll')}
        </Link>
      )}
    </div>
  )
}

/** One dark-glass shelf tile: rounded cover frame, crisp title and a quiet mono subtitle. */
function PlaylistTile({
  to,
  from,
  name,
  subtitle,
  trackIds,
  artwork,
  badge,
}: {
  to: string
  from: string
  name: string
  subtitle: string
  trackIds: string[]
  artwork?: string
  badge?: string
}) {
  return (
    <Link to={to} state={{ from }} className="group block min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80">
      <div className="hairline min-w-0 rounded-2xl bg-raised/50 p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-sm transition-[border-color,background-color,box-shadow] duration-200 ease-out group-hover:border-accent/45 group-hover:bg-raised-2/70 group-hover:shadow-float motion-reduce:transition-none">
        <div className="relative aspect-square w-full overflow-hidden rounded-xl">
          <PlaylistCover trackIds={trackIds} name={name} artwork={artwork} className="h-full w-full" />
          {badge && (
            <span className="pointer-events-none absolute right-2 top-2 rounded-full border border-accent/30 bg-black/60 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-accent backdrop-blur-md">
              {badge}
            </span>
          )}
          <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-white/[0.06] transition-colors duration-200 group-hover:ring-accent/30" />
        </div>
        <div className="min-w-0 px-1 pb-1 pt-2.5">
          <p className="truncate text-sm font-medium leading-snug text-fg transition-colors group-hover:text-accent">
            {name}
          </p>
          <p className="tnum mt-0.5 truncate font-mono text-xs text-dim">{subtitle}</p>
        </div>
      </div>
    </Link>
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
      <section className="space-y-10 pt-4 md:pt-5">
        {/* Playlists — rendered unconditionally so the "+ New playlist" card never disappears. */}
        <div>
          <SectionHeading title={t('section.playlists')} />
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {/* Pinned system playlist: audio files imported on this device. */}
            <li className="min-w-0">
              <PlaylistTile
                to="/imported"
                from={location.pathname}
                name={t('imported.title')}
                subtitle={tCount('count.track', imported.length)}
                trackIds={imported.map((track) => track.id)}
              />
            </li>

            {/* Pinned system playlist: tracks saved to the library from search. */}
            <li className="min-w-0">
              <PlaylistTile
                to="/saved"
                from={location.pathname}
                name={t('saved.title')}
                subtitle={tCount('count.track', saved.length)}
                trackIds={saved.map((track) => track.id)}
                badge={t('saved.badge')}
              />
            </li>

            {/* New playlist card */}
            <li className="min-w-0">
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="group flex aspect-square w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-strong bg-raised/35 px-2 text-dim transition-[border-color,background-color,color] duration-200 hover:border-accent/60 hover:bg-accent/[0.06] hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
              >
                <span
                  aria-hidden="true"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-fg/[0.03] transition-colors group-hover:border-accent/40 group-hover:bg-accent/10"
                >
                  <PlusIcon size={22} />
                </span>
                <span className="px-1 text-center text-xs font-medium leading-snug">{t('playlist.new')}</span>
              </button>
            </li>

            {playlists.map((p) => (
              <li key={p.id} className="min-w-0">
                <PlaylistTile
                  to={`/my-playlists/${p.id}`}
                  from={location.pathname}
                  name={p.name}
                  subtitle={tCount('count.track', presentTrackIds(p.trackIds, tracksById).length)}
                  trackIds={p.trackIds}
                  artwork={p.artwork}
                />
              </li>
            ))}
          </ul>
        </div>

        {/* Albums — the full shelf, so albums are discoverable beyond the home screen. */}
        {albums.length > 0 && (
          <div>
            <SectionHeading title={t('section.albums')} />
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
              {albums.map((album) => (
                <li key={album.id} className="min-w-0">
                  <PlaylistTile
                    to={`/albums/${album.id}`}
                    from={location.pathname}
                    name={album.title}
                    subtitle={album.artist}
                    trackIds={NO_TRACK_IDS}
                    artwork={album.artwork}
                  />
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
            <EmptyState
              compact
              icon={<HeartIcon size={18} />}
              title={t('liked.empty.title')}
              body={t('liked.empty.body')}
              action={
                <Link
                  to="/"
                  className="inline-flex h-9 items-center rounded-full border border-accent/35 bg-accent/10 px-4 text-xs font-medium text-accent transition-colors hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                >
                  {t('empty.explore')}
                </Link>
              }
            />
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
          className="animate-fade fixed inset-0 z-[55] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('action.close')}
            onClick={() => setCreating(false)}
            className="absolute inset-0"
          />
          <div className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-line/80 bg-raised/95 p-5 shadow-[0_30px_80px_-24px_rgba(0,0,0,0.9)] backdrop-blur-xl sm:p-6">
            <div className="mb-5 flex min-w-0 items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent/10 text-accent"
                >
                  <PlusIcon size={16} />
                </span>
                <p className="truncate text-sm font-semibold text-fg">{t('playlist.new')}</p>
              </div>
              <button
                type="button"
                onClick={() => setCreating(false)}
                aria-label={t('action.close')}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                <CloseIcon size={16} />
              </button>
            </div>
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
