import { NavLink } from 'react-router-dom'
import { useLibrary } from '@/store/library'
import { useLikes } from '@/store/likes'
import { CONTAINER } from './layout'

const tab = ({ isActive }: { isActive: boolean }) =>
  `border-b-2 pb-3 text-sm transition-colors ${
    isActive ? 'border-accent text-fg' : 'border-transparent text-dim hover:text-fg'
  }`

export function Header() {
  const total = useLibrary((s) => s.tracks.length)
  const liked = useLikes((s) => Object.keys(s.likedAt).length)
  const albums = useLibrary((s) => s.albums.length)
  const playlists = useLibrary((s) => s.playlists.length)

  return (
    <header className="shrink-0 border-b border-line pt-[env(safe-area-inset-top)]">
      <div className={CONTAINER}>
        <div className="flex h-12 items-center justify-between">
          <h1 className="flex items-center gap-2 font-mono text-xs font-medium uppercase tracking-[0.22em] text-fg">
            <span aria-hidden="true" className="h-2 w-2 bg-accent" />
            Monolith
          </h1>
          <p className="tnum font-mono text-xs text-dim">
            {total} {total === 1 ? 'track' : 'tracks'}
          </p>
        </div>
        <nav aria-label="Primary" className="flex gap-6">
          <NavLink to="/" end className={tab}>
            Library
          </NavLink>
          <NavLink to="/albums" className={tab}>
            Albums
            {albums > 0 && playlists > 0 && (
              <span className="tnum ml-2 font-mono text-xs text-dim">{albums + playlists}</span>
            )}
          </NavLink>
          <NavLink to="/liked" className={tab}>
            Liked
            <span className="tnum ml-2 font-mono text-xs text-dim">{liked}</span>
          </NavLink>
        </nav>
      </div>
    </header>
  )
}