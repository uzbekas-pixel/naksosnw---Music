import { NavLink } from 'react-router-dom'
import { useLibrary } from '@/store/library'
import { CONTAINER } from './layout'
import { AddTracksButton } from '@/components/import/AddTracksButton'

// iOS-style segmented control: a dark pill wrapper with a raised highlight on the active tab.
const seg = (isActive: boolean) =>
  `rounded-full px-4 py-1.5 text-sm transition-all duration-300 ease-out ${
    isActive
      ? 'bg-raised-2 text-fg shadow-[0_1px_2px_rgba(0,0,0,0.45)] ring-1 ring-white/10'
      : 'text-dim hover:bg-white/5 hover:text-fg'
  }`

export function Header() {
  const total = useLibrary((s) => s.tracks.length)

  return (
    <header className="shrink-0 border-b border-line pt-[env(safe-area-inset-top)]">
      <div className={CONTAINER}>
        <div className="flex h-12 items-center justify-between">
          <h1 className="flex items-center gap-2 font-mono text-xs font-medium uppercase tracking-[0.22em] text-fg">
            <span aria-hidden="true" className="h-2 w-2 bg-accent" />
            Monolith
          </h1>
          <div className="flex items-center gap-3">
            <p className="tnum font-mono text-xs text-dim">
              {total} {total === 1 ? 'track' : 'tracks'}
            </p>
            <AddTracksButton />
          </div>
        </div>
        <nav
          aria-label="Primary"
          className="mb-3 inline-flex w-fit items-center gap-1 rounded-full border border-line bg-raised p-1"
        >
          <NavLink to="/" end className={({ isActive }) => seg(isActive)}>
            Library
          </NavLink>
          <NavLink to="/albums" className={({ isActive }) => seg(isActive)}>
            Albums
          </NavLink>
        </nav>
      </div>
    </header>
  )
}
