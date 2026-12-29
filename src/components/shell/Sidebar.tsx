import { lazy, Suspense, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { NoteIcon, SearchIcon } from '@/components/icons'
import { ChatIcon, HomeIcon, HubIcon, PanelLeftCloseIcon } from '@/components/icons-extra'
import { BrandMark } from '@/components/ui/BrandMark'
import { useT } from '@/lib/i18n'
import { useUi } from '@/store/ui'

// The profile pill is loaded on demand so the account store stays out of the main entry chunk.
const SidebarProfile = lazy(() =>
  import('@/components/shell/SidebarProfile').then((m) => ({ default: m.SidebarProfile })),
)

interface Destination {
  to: string
  end?: boolean
  labelKey: 'nav.home' | 'nav.hub' | 'nav.library' | 'nav.chat'
  icon: ReactNode
}

/** Desktop rail destinations after Search, in exact order: Home, Library, Hub, Chat. */
const DESTINATIONS: Destination[] = [
  { to: '/', end: true, labelKey: 'nav.home', icon: <HomeIcon size={18} /> },
  { to: '/albums', labelKey: 'nav.library', icon: <NoteIcon size={18} /> },
  { to: '/hub', labelKey: 'nav.hub', icon: <HubIcon size={18} /> },
  { to: '/chat', labelKey: 'nav.chat', icon: <ChatIcon size={18} /> },
]

function navItemClass(isActive: boolean): string {
  return `group relative flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
    isActive ? 'bg-accent/12 font-medium text-fg' : 'text-dim hover:bg-fg/[0.05] hover:text-fg'
  }`
}

/**
 * Desktop (md+) navigation rail. A compact frosted sidebar with the brand and a collapse button at
 * the top, and the four primary destinations below it. Active items get an accent tint, an accent
 * rail marker and `aria-current="page"` (set by NavLink). Hidden on mobile, where `BottomNav` takes
 * over. When collapsed the rail animates to zero width (instant for reduced motion) and the header
 * shows the reopen button in its place.
 */
export function Sidebar({
  collapsed = false,
  onCollapse,
}: {
  collapsed?: boolean
  onCollapse: () => void
}) {
  const t = useT()
  const searchOpen = useUi((s) => s.libraryOpen)
  return (
    <aside
      id="app-sidebar"
      aria-hidden={collapsed || undefined}
      inert={collapsed}
      className={`hidden h-full shrink-0 overflow-hidden border-r border-line bg-raised/70 pt-[env(safe-area-inset-top)] backdrop-blur-xl transition-[width,opacity] duration-300 ease-out motion-reduce:transition-none md:flex md:flex-col ${
        collapsed
          ? 'pointer-events-none w-0 border-r-0 opacity-0'
          : 'w-[var(--sidebar-width)] opacity-100'
      }`}
    >
      {/* Fixed-width inner column so labels never reflow while the rail width animates. */}
      <div className="flex h-full w-[12rem] shrink-0 flex-col overflow-hidden lg:w-[14rem]">
        <div className="flex h-12 items-center gap-2 px-4 lg:px-5">
          <Link
            to="/"
            aria-label={t('nav.brand')}
            className="flex min-w-0 items-center gap-2 rounded-sm font-mono text-xs font-medium uppercase tracking-[0.2em] text-fg transition-opacity duration-200 hover:opacity-70 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none motion-reduce:transition-none"
          >
            <BrandMark size={19} className="shrink-0 text-fg" />
            <span className="truncate">naksosnw</span>
          </Link>
          <button
            type="button"
            onClick={onCollapse}
            aria-expanded={!collapsed}
            aria-controls="app-sidebar"
            aria-label={t('nav.collapseSidebar')}
            title={t('nav.collapseSidebar')}
            className="ml-auto grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line/80 bg-fg/[0.03] text-dim transition-colors duration-150 hover:border-accent/40 hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
          >
            <PanelLeftCloseIcon size={16} />
          </button>
        </div>

        <p className="px-5 pb-1 pt-3 font-mono text-[10px] uppercase tracking-[0.18em] text-dim/70">
          {t('nav.primary')}
        </p>
        <nav aria-label={t('nav.primary')} className="flex flex-col gap-1 px-2 lg:px-3">
          <button
            type="button"
            onClick={() => useUi.getState().openLibrary()}
            aria-expanded={searchOpen}
            className={navItemClass(searchOpen)}
          >
            <span
              aria-hidden="true"
              className={`absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent transition-opacity duration-150 motion-reduce:transition-none ${
                searchOpen ? 'opacity-100' : 'opacity-0'
              }`}
            />
            <span className={searchOpen ? 'shrink-0 text-accent' : 'shrink-0'}>
              <SearchIcon size={18} />
            </span>
            <span className="min-w-0 truncate">{t('search.title')}</span>
          </button>
          {DESTINATIONS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => navItemClass(isActive)}>
              {({ isActive }) => (
                <>
                  <span
                    aria-hidden="true"
                    className={`absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent transition-opacity duration-150 motion-reduce:transition-none ${
                      isActive ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  <span className={isActive ? 'shrink-0 text-accent' : 'shrink-0'}>{item.icon}</span>
                  <span className="min-w-0 truncate">{t(item.labelKey)}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Desktop-only profile pill: pinned to the bottom of the rail, separate from the mini player. */}
        <div className="mt-auto border-t border-line/70 p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] lg:p-3">
          <Suspense
            fallback={
              <div aria-hidden="true" className="h-[3.375rem] rounded-xl border border-line/70 bg-fg/[0.03]" />
            }
          >
            <SidebarProfile />
          </Suspense>
        </div>
      </div>
    </aside>
  )
}
