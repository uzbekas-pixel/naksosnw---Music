import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useLibrary } from '@/store/library'
import { CONTAINER } from './layout'
import { GamepadIcon } from '@/components/icons-extra'
import { AddTracksButton } from '@/components/import/AddTracksButton'
import { tCount, useT } from '@/lib/i18n'
import { useLocalTracks } from '@/store/localTracks'
import { useUi } from '@/store/ui'

// iOS-style segmented control: a dark pill wrapper with a raised highlight on the active tab.
const seg = (isActive: boolean) =>
  `rounded-full px-4 py-1.5 text-sm transition-all duration-300 ease-out ${
    isActive
      ? 'bg-raised-2 text-fg shadow-[0_1px_2px_rgba(0,0,0,0.45)] ring-1 ring-fg/10'
      : 'text-dim hover:bg-fg/5 hover:text-fg'
  }`

export function Header() {
  const t = useT()
  const total = useLibrary((s) => s.tracks.length)
  const location = useLocation()
  const navigate = useNavigate()
  const onSettings = location.pathname === '/settings'

  return (
    <header className="shrink-0 border-b border-line pt-[env(safe-area-inset-top)]">
      <div className={CONTAINER}>
        <div className="flex h-12 items-center justify-between">
          <button
            type="button"
            onClick={() => navigate(onSettings ? '/' : '/settings')}
            aria-label={onSettings ? t('settings.close') : t('settings.open')}
            aria-current={onSettings ? 'page' : undefined}
            className={`flex items-center gap-2 rounded-sm font-mono text-xs font-medium uppercase tracking-[0.22em] transition-opacity duration-200 hover:opacity-70 ${
              onSettings ? 'text-accent' : 'text-fg'
            }`}
          >
            <span aria-hidden="true" className="h-2 w-2 bg-accent" />
            Monolith
          </button>
          <div className="flex items-center gap-3">
            <p className="tnum font-mono text-xs text-dim">{tCount('count.track', total)}</p>
            <div data-onboard="add-tracks" className="flex items-center">
              <AddTracksButton />
            </div>
          </div>
        </div>
        <div className="mb-3 flex items-center justify-between gap-3">
          <nav
            aria-label={t('nav.primary')}
            className="inline-flex w-fit items-center gap-1 rounded-full border border-line bg-raised p-1"
          >
            <NavLink to="/" end className={({ isActive }) => seg(isActive)}>
              {t('nav.home')}
            </NavLink>
            <NavLink to="/albums" className={({ isActive }) => seg(isActive)}>
              {t('nav.albums')}
            </NavLink>
          </nav>
          <button
            type="button"
            aria-label={t('game.open')}
            title={t('game.open')}
            onClick={() => {
              if (total < 4) {
                useLocalTracks.getState().notify('warn', t('game.needTracks'))
                return
              }
              useUi.getState().openGame()
            }}
            className="hairline grid h-8 w-8 place-items-center rounded-sm text-dim transition-colors hover:bg-raised-2 hover:text-accent"
          >
            <GamepadIcon size={16} />
          </button>
        </div>
      </div>
    </header>
  )
}
