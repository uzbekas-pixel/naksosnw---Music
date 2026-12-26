import { NavLink, useLocation } from 'react-router-dom'
import { NoteIcon } from '@/components/icons'
import { HomeIcon, HubIcon, UserIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import type { ComponentType } from 'react'

interface NavIconProps {
  size?: number
  strokeWidth?: number
  className?: string
}

interface Destination {
  to: string
  end?: boolean
  labelKey: 'nav.home' | 'nav.hub' | 'nav.library' | 'nav.profile'
  Icon: ComponentType<NavIconProps>
}

/** Same four destinations as the desktop sidebar, same order. */
const DESTINATIONS: Destination[] = [
  { to: '/', end: true, labelKey: 'nav.home', Icon: HomeIcon },
  { to: '/hub', labelKey: 'nav.hub', Icon: HubIcon },
  { to: '/albums', labelKey: 'nav.library', Icon: NoteIcon },
  { to: '/profile', labelKey: 'nav.profile', Icon: UserIcon },
]

/** Index of the active tab for the shared sliding indicator (-1 when no tab owns the route). */
function activeTabIndex(pathname: string): number {
  if (pathname === '/') return 0
  if (pathname === '/hub' || pathname.startsWith('/hub/')) return 1
  if (pathname === '/albums' || pathname.startsWith('/albums/')) return 2
  if (pathname === '/profile' || pathname.startsWith('/profile/')) return 3
  return -1
}

/**
 * Mobile (< md) bottom navigation bar: four equal icon-only tabs with the safe-area inset at the
 * bottom. Each tab keeps its name for assistive tech and tooltips via `aria-label` / `title`.
 * The active state is a subtle accent icon plus one shared top rail/glow that slides smoothly
 * between tabs (instant when reduced motion is enabled). Keyboard focus draws a clean circular
 * ring around the icon only, so it never forms a rectangular box or a double outline.
 * The player bar sits directly above it (see PlayerBar's bottom offset), and scrollable views
 * reserve `--spacing-nav` so the last row is reachable. Hidden from md up, where `Sidebar` shows.
 */
export function BottomNav() {
  const t = useT()
  const { pathname } = useLocation()
  const activeIndex = activeTabIndex(pathname)

  return (
    <nav
      aria-label={t('nav.primary')}
      className="pb-safe fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-raised/85 backdrop-blur-xl md:hidden"
    >
      {/* Shared active indicator: slides from tab to tab instead of highlighting each tab alone. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <span
          className="absolute inset-y-0 left-0 w-1/4 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{
            transform: `translateX(${activeIndex * 100}%)`,
            opacity: activeIndex >= 0 ? 1 : 0,
          }}
        >
          <span className="absolute left-1/2 top-0 h-[2px] w-9 -translate-x-1/2 rounded-b-full bg-accent shadow-[0_0_10px_color-mix(in_srgb,var(--color-accent)_50%,transparent)]" />
          <span className="absolute left-1/2 top-1/2 h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,color-mix(in_srgb,var(--color-accent)_16%,transparent)_0%,transparent_72%)]" />
        </span>
      </span>

      {DESTINATIONS.map(({ to, end, labelKey, Icon }) => {
        const label = t(labelKey)
        return (
          <NavLink
            key={to}
            to={to}
            end={end}
            aria-label={label}
            title={label}
            className={({ isActive }) =>
              `group relative flex h-[var(--spacing-nav)] items-center justify-center focus-visible:outline-none ${
                isActive ? 'text-accent' : 'text-dim hover:text-fg'
              }`
            }
          >
            {({ isActive }) => (
              <span
                aria-hidden="true"
                className={`relative grid h-10 w-10 place-items-center rounded-full transition-[transform,color] duration-200 ease-out group-focus-visible:ring-2 group-focus-visible:ring-accent/70 motion-reduce:transition-none ${
                  isActive ? 'scale-105 text-accent' : 'scale-100 group-hover:text-fg group-active:scale-95'
                }`}
              >
                <Icon
                  size={22}
                  strokeWidth={isActive ? 2.15 : 1.85}
                  className={`transition-[filter] duration-200 ease-out motion-reduce:transition-none ${
                    isActive
                      ? 'drop-shadow-[0_0_6px_color-mix(in_srgb,var(--color-accent)_45%,transparent)]'
                      : ''
                  }`}
                />
              </span>
            )}
          </NavLink>
        )
      })}
    </nav>
  )
}
