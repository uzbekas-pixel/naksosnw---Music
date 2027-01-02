import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { NoteIcon, SearchIcon } from '@/components/icons'
import { ChatIcon, HomeIcon, HubIcon, PanelLeftCloseIcon } from '@/components/icons-extra'
import { BrandMark } from '@/components/ui/BrandMark'
import { useT } from '@/lib/i18n'

// The profile pill is loaded on demand so the account store stays out of the main entry chunk.
const SidebarProfile = lazy(() =>
  import('@/components/shell/SidebarProfile').then((m) => ({ default: m.SidebarProfile })),
)

interface Destination {
  to: string
  end?: boolean
  labelKey: 'search.title' | 'nav.home' | 'nav.hub' | 'nav.library' | 'nav.chat'
  icon: ReactNode
}

/** Desktop rail destinations in exact order: Search, Home, Library, Hub, Chat. */
const NAV_ITEMS: Destination[] = [
  { to: '/search', labelKey: 'search.title', icon: <SearchIcon size={18} /> },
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

function railItemClass(isActive: boolean): string {
  return `group relative mx-auto grid h-11 w-11 place-items-center rounded-xl transition-[background-color,color,transform,box-shadow] duration-150 active:scale-95 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
    isActive
      ? 'bg-accent/15 text-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] ring-1 ring-accent/25'
      : 'text-dim hover:bg-fg/[0.06] hover:text-fg'
  }`
}

function ActiveRailMarker({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent transition-opacity duration-150 motion-reduce:transition-none ${
        active ? 'opacity-100' : 'opacity-0'
      }`}
    />
  )
}

/**
 * Desktop (md+) navigation sidebar with two layouts that share one animated width token:
 * expanded (brand link, labels, collapse control) and a compact icon rail (brand button that
 * expands the sidebar, Search, Home, Library, Hub, Chat, profile avatar). The rail stays
 * interactive when collapsed, so navigation and the expand action are always one click away.
 * Hidden on mobile, where `BottomNav`
 * takes over. Width changes animate through `--sidebar-width`, so the content column and the
 * floating player bar stay aligned; reduced-motion users get the change instantly.
 */
export function Sidebar({
  collapsed = false,
  onCollapse,
  onExpand,
}: {
  collapsed?: boolean
  onCollapse: () => void
  onExpand: () => void
}) {
  const t = useT()
  // Move focus to the control that stays visible after a user toggle, so focus is never lost
  // inside the now-inert panel. Initial mount leaves focus alone.
  const railLogoRef = useRef<HTMLButtonElement>(null)
  const collapseBtnRef = useRef<HTMLButtonElement>(null)
  const toggledRef = useRef(false)
  useEffect(() => {
    if (!toggledRef.current) return
    toggledRef.current = false
    if (collapsed) railLogoRef.current?.focus()
    else collapseBtnRef.current?.focus()
  }, [collapsed])
  const handleExpand = () => {
    toggledRef.current = true
    onExpand()
  }
  const handleCollapse = () => {
    toggledRef.current = true
    onCollapse()
  }
  return (
    <aside
      id="app-sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
      className="relative hidden h-full w-[var(--sidebar-width)] shrink-0 overflow-hidden border-r border-line bg-raised/70 pt-[env(safe-area-inset-top)] backdrop-blur-xl transition-[width] duration-300 ease-out motion-reduce:transition-none md:flex md:flex-col"
    >
      {/* Compact icon rail: visible and interactive only while collapsed. */}
      <div
        aria-hidden={!collapsed || undefined}
        inert={!collapsed}
        className={`absolute inset-y-0 left-0 z-10 flex w-[var(--sidebar-rail-width)] flex-col overflow-hidden transition-opacity duration-200 motion-reduce:transition-none ${
          collapsed ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <div className="flex h-12 shrink-0 items-center justify-center px-1.5">
          {/* Collapsed mode: the brand mark itself expands the sidebar instead of navigating home. */}
          <button
            ref={railLogoRef}
            type="button"
            onClick={handleExpand}
            aria-expanded={false}
            aria-controls="app-sidebar"
            aria-label={t('nav.openSidebar')}
            title={t('nav.openSidebar')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-fg transition-[background-color,color,transform] duration-150 hover:bg-fg/[0.06] active:scale-95 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <BrandMark size={19} className="shrink-0 text-fg" />
          </button>
        </div>

        <nav
          aria-label={t('nav.primary')}
          className="mt-1 flex min-h-0 flex-1 flex-col gap-1.5 overflow-x-hidden overflow-y-auto px-2 py-1"
        >
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={t(item.labelKey)}
              className={({ isActive }) => railItemClass(isActive)}
            >
              {({ isActive }) => (
                <>
                  <ActiveRailMarker active={isActive} />
                  <span className="sr-only">{t(item.labelKey)}</span>
                  <span className="shrink-0">{item.icon}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="shrink-0 border-t border-line/70 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <Suspense
            fallback={
              <div
                aria-hidden="true"
                className="mx-auto h-11 w-11 rounded-[16px] border border-line/70 bg-fg/[0.03]"
              />
            }
          >
            <SidebarProfile compact />
          </Suspense>
        </div>
      </div>

      {/* Expanded column: fixed inner width so labels never reflow while the width animates. */}
      <div
        aria-hidden={collapsed || undefined}
        inert={collapsed}
        className={`flex h-full w-[12rem] shrink-0 flex-col overflow-hidden transition-opacity duration-200 lg:w-[14rem] motion-reduce:transition-none ${
          collapsed ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
      >
        <div className="flex h-12 shrink-0 items-center gap-2 px-4 lg:px-5">
          <Link
            to="/"
            aria-label={t('nav.brand')}
            className="flex min-w-0 items-center gap-2 rounded-sm font-mono text-xs font-medium uppercase tracking-[0.2em] text-fg transition-opacity duration-200 hover:opacity-70 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none motion-reduce:transition-none"
          >
            <BrandMark size={19} className="shrink-0 text-fg" />
            <span className="truncate">naksosnw</span>
          </Link>
          <button
            ref={collapseBtnRef}
            type="button"
            onClick={handleCollapse}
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
        <nav aria-label={t('nav.primary')} className="flex flex-col gap-1 overflow-x-hidden overflow-y-auto px-2 lg:px-3">
          {NAV_ITEMS.map((item) => (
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
              <div aria-hidden="true" className="h-[3.5rem] rounded-2xl border border-line/70 bg-fg/[0.03]" />
            }
          >
            <SidebarProfile />
          </Suspense>
        </div>
      </div>
    </aside>
  )
}
