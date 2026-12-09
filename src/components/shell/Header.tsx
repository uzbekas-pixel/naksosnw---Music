import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useLibrary } from '@/store/library'
import { CONTAINER } from './layout'
import { SearchIcon } from '@/components/icons'
import { GamepadIcon, UserIcon } from '@/components/icons-extra'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { useT } from '@/lib/i18n'
import { useAuth } from '@/store/auth'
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
  // The Home/Albums tabs are a top-level affordance: shown on those two routes only, so detail
  // views (artist, album, playlist, settings…) keep a quiet header with just the brand and profile.
  const showTabs = location.pathname === '/' || location.pathname === '/albums'
  const accountAvailable = useAuth((s) => s.available)
  const userId = useAuth((s) => s.userId)
  const accountName = useAuth((s) => s.name)
  const avatarUrl = useAuth((s) => s.avatarUrl)
  const accountEmail = useAuth((s) => s.email)

  // One button for the whole account: signed out it opens the sign-in modal, signed in it reveals
  // the profile. It only exists when the cloud backend is configured.
  const accountLabel = userId ? t('auth.account') : t('auth.signIn')
  const openAccount = () => {
    const ui = useUi.getState()
    if (userId) ui.openProfile()
    else ui.openAuth()
  }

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
            naksosnw
          </button>
          <div className="flex items-center gap-3">
            {/* Search: a single compact icon on every screen size. Tapping it opens the search
                overlay, so the header never spends a full row on an input. Fixed 32px box with a
                colour-only transition and `touch-manipulation`, so tapping it never shifts the row,
                scales the icon or triggers the browser's double-tap zoom. */}
            <button
              type="button"
              onClick={() => useUi.getState().openLibrary()}
              aria-label={t('search.title')}
              title={t('search.title')}
              className="hairline grid h-8 w-8 shrink-0 touch-manipulation select-none place-items-center rounded-full text-dim transition-colors hover:border-line-strong hover:bg-raised-2 hover:text-fg active:bg-raised-2"
            >
              <SearchIcon size={16} />
            </button>
            {accountAvailable && (
              <button
                type="button"
                data-onboard="profile"
                onClick={openAccount}
                aria-label={accountLabel}
                title={userId ? (accountEmail ?? accountLabel) : accountLabel}
                className={`grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full transition-colors ${
                  userId
                    ? 'ring-1 ring-accent/40 hover:ring-accent/70'
                    : 'hairline text-dim hover:border-line-strong hover:text-fg'
                }`}
              >
                {userId ? (
                  <ProfileAvatar
                    name={accountName || accountEmail || ''}
                    avatarUrl={avatarUrl}
                    className="h-full w-full"
                    iconSize={16}
                  />
                ) : (
                  <UserIcon size={16} />
                )}
              </button>
            )}
          </div>
        </div>
        {showTabs && (
          <div className="mb-3 flex items-center justify-between gap-3">
            <nav
              aria-label={t('nav.primary')}
              className="inline-flex w-fit items-center gap-1 rounded-full border border-line bg-raised p-1"
            >
              <NavLink to="/" end className={({ isActive }) => seg(isActive)}>
                {t('nav.home')}
              </NavLink>
              <NavLink to="/albums" className={({ isActive }) => seg(isActive)}>
                {t('nav.library')}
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
        )}
      </div>
    </header>
  )
}
