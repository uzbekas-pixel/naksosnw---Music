import { NavLink, useLocation } from 'react-router-dom'
import { NoteIcon } from '@/components/icons'
import { ChatIcon, HomeIcon, HubIcon, UserIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { useUi } from '@/store/ui'
import type { ComponentType } from 'react'

interface NavIconProps {
  size?: number
  strokeWidth?: number
  className?: string
}

interface Destination {
  to: string
  end?: boolean
  labelKey: 'nav.home' | 'nav.hub' | 'nav.library' | 'nav.chat' | 'nav.profile'
  Icon: ComponentType<NavIconProps>
}

/** Five equal destinations in exact order: Home, Hub, Library, Chat, Profile. */
const DESTINATIONS: Destination[] = [
  { to: '/', end: true, labelKey: 'nav.home', Icon: HomeIcon },
  { to: '/hub', labelKey: 'nav.hub', Icon: HubIcon },
  { to: '/albums', labelKey: 'nav.library', Icon: NoteIcon },
  { to: '/chat', labelKey: 'nav.chat', Icon: ChatIcon },
  { to: '/profile', labelKey: 'nav.profile', Icon: UserIcon },
]

/** Index of the active tab for the shared sliding indicator (-1 when no tab owns the route). */
function activeTabIndex(pathname: string): number {
  if (pathname === '/') return 0
  if (pathname === '/hub' || pathname.startsWith('/hub/')) return 1
  if (pathname === '/albums' || pathname.startsWith('/albums/')) return 2
  if (pathname === '/chat' || pathname.startsWith('/chat/')) return 3
  if (pathname === '/profile' || pathname.startsWith('/profile/')) return 4
  return -1
}

/**
 * Mobile (< md) bottom navigation bar: five equal icon-only tabs with the safe-area inset at the
 * bottom. Each tab keeps its accessible name through `aria-label` (and a hover `title`), so screen
 * readers and desktop-width tooltips still announce it while the bar stays compact and uncluttered.
 * All five icons fit cleanly down to 360 px with no horizontal scroll. The active state is a
 * subtle accent icon plus one shared top rail/glow that slides smoothly between tabs (instant when
 * reduced motion is on). The player bar sits directly above it (see PlayerBar's bottom offset),
 * and scrollable views reserve `--spacing-nav` so the last row is reachable. Hidden from md up,
 * where `Sidebar` shows. Inside a mobile direct chat thread the bar slides down and fades out, then
 * slides back up when the chat list returns, so the conversation gets the full height.
 */
export function BottomNav() {
  const t = useT()
  const { pathname } = useLocation()
  const threadOpen = useUi((s) => s.chatThreadOpen)
  const activeIndex = activeTabIndex(pathname)

  return (
    <nav
      aria-label={t('nav.primary')}
      aria-hidden={threadOpen || undefined}
      inert={threadOpen}
      className={`shell-bottom-nav pb-safe fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 overflow-hidden border-t border-line bg-raised/85 backdrop-blur-xl transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none md:hidden ${
        threadOpen ? 'pointer-events-none translate-y-full opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      {/* Shared active indicator: slides from tab to tab instead of highlighting each tab alone. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <span
          className="absolute inset-y-0 left-0 w-1/5 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{
            transform: `translateX(${activeIndex * 100}%)`,
            opacity: activeIndex >= 0 ? 1 : 0,
          }}
        >
          {/* Soft diffusing glow: a radial wash that emanates from the top edge and spreads
              downward/outward like soft light rays, plus a thin bright core line on top. */}
          <span className="bottom-nav-glow absolute left-1/2 top-0 h-14 w-16 -translate-x-1/2 -translate-y-1 bg-[radial-gradient(ellipse_55%_100%_at_50%_0%,color-mix(in_srgb,var(--color-accent)_34%,transparent),transparent_74%)] opacity-90 transition-opacity duration-300 motion-reduce:transition-none" />
          <span className="bottom-nav-rail absolute left-1/2 top-0 h-[1.5px] w-10 -translate-x-1/2 rounded-full bg-accent/85 shadow-[0_0_10px_color-mix(in_srgb,var(--color-accent)_55%,transparent)]" />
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
              `group relative flex h-[var(--spacing-nav)] min-w-0 items-center justify-center px-0.5 focus-visible:outline-none ${
                isActive ? 'text-accent' : 'text-dim hover:text-fg'
              }`
            }
          >
            {({ isActive }) => (
              <span
                aria-hidden="true"
                className={`grid h-10 w-10 place-items-center transition-[transform,color] duration-200 ease-out group-focus-visible:ring-2 group-focus-visible:ring-accent/70 motion-reduce:transition-none ${
                  isActive
                    ? 'scale-105 text-accent'
                    : 'scale-100 text-dim group-hover:text-fg group-active:scale-95'
                }`}
              >
                <Icon
                  size={22}
                  strokeWidth={isActive ? 2.15 : 1.85}
                  className={`shrink-0 transition-[filter] duration-200 ease-out motion-reduce:transition-none ${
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
