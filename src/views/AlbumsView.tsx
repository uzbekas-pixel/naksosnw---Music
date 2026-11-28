import { EmptyState } from '@/components/tracklist/EmptyState'
import { useLibrary } from '@/store/library'
import { NavLink } from 'react-router-dom'

export function AlbumsView() {
  const albums = useLibrary((s) => s.albums)
  const playlists = useLibrary((s) => s.playlists)
  const status = useLibrary((s) => s.status)

  if (status === 'error') {
    return (
      <EmptyState title="Couldn't load your library" body="Check that library.json exists and uses version 2." />
    )
  }

  if (status !== 'ready') {
    return <EmptyState title="Loading library…" />
  }

  const hasAlbums = albums.length > 0
  const hasPlaylists = playlists.length > 0

  if (!hasAlbums && !hasPlaylists) {
    return <EmptyState title="No albums or playlists" body="Add albums and playlists to public/library.json." />
  }

  return (
    <section className="pt-5">
      {hasAlbums && (
        <div className="mb-8">
          <h2 className="mb-4 px-4 text-sm font-medium uppercase tracking-wider text-dim">Albums</h2>
          <div className="grid grid-cols-2 gap-4 px-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {albums.map((album) => (
              <NavLink
                key={album.id}
                to={`/albums/${album.id}`}
                className="group flex flex-col gap-2"
              >
                <div className="aspect-square overflow-hidden rounded-sm bg-elevated border border-line group-hover:border-accent/50 transition-colors">
                  {album.artwork ? (
                    <img
                      src={album.artwork}
                      alt={album.title}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-dim">
                      <svg className="h-12 w-12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <path d="M21 15l-5-5L5 21" />
                      </svg>
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm text-fg group-hover:text-accent transition-colors">{album.title}</p>
                  <p className="truncate text-xs text-dim">{album.artist}</p>
                </div>
              </NavLink>
            ))}
          </div>
        </div>
      )}

      {hasPlaylists && (
        <div>
          <h2 className="mb-4 px-4 text-sm font-medium uppercase tracking-wider text-dim">Playlists</h2>
          <div className="grid grid-cols-2 gap-4 px-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {playlists.map((playlist) => (
              <NavLink
                key={playlist.id}
                to={`/playlists/${playlist.id}`}
                className="group flex flex-col gap-2"
              >
                <div className="aspect-square overflow-hidden rounded-sm bg-elevated border border-line group-hover:border-accent/50 transition-colors">
                  {playlist.artwork ? (
                    <img
                      src={playlist.artwork}
                      alt={playlist.name}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-dim">
                      <svg className="h-12 w-12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                        <path d="M9 18V5l12-2v13" />
                        <circle cx="6" cy="18" r="3" />
                        <circle cx="18" cy="16" r="3" />
                      </svg>
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm text-fg group-hover:text-accent transition-colors">{playlist.name}</p>
                  {playlist.description && (
                    <p className="truncate text-xs text-dim">{playlist.description}</p>
                  )}
                </div>
              </NavLink>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
