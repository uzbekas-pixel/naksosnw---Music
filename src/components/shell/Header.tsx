import { Link } from 'react-router-dom'
import { CONTAINER } from './layout'
import { SearchIcon } from '@/components/icons'
import { PanelLeftOpenIcon } from '@/components/icons-extra'
import { BrandMark } from '@/components/ui/BrandMark'
import { useT } from '@/lib/i18n'
import { useUi } from '@/store/ui'

/**
 * Minimal top bar that scrolls with the page. Brand sits on the left and the Search trigger sits
 * cleanly on the right edge. Primary navigation lives in `Sidebar` / `BottomNav`, the account is a
 * first-class destination at `/profile`, and Game mode lives beside the short tracks section on
 * Home so the top bar never gets crowded on narrow screens.
 */
export function Header({
  sidebarCollapsed = false,
  onReopenSidebar,
}: {
  sidebarCollapsed?: boolean
  onReopenSidebar?: () => void
} = {}) {
  const t = useT()

  return (
    <header className="pt-[env(safe-area-inset-top)]">
      <div className={CONTAINER}>
        <div className="flex h-12 items-center gap-1.5">
          <Link
            to="/"
            aria-label={t('nav.brand')}
            className="flex items-center gap-2 rounded-sm font-mono text-xs font-medium uppercase tracking-[0.22em] text-fg transition-opacity duration-200 hover:opacity-70 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none motion-reduce:transition-none md:hidden"
          >
            <BrandMark size={19} className="text-fg" />
            <span className="truncate">naksosnw</span>
          </Link>

          {/* Desktop: when the sidebar is collapsed, the reopen control sits at the start of the top
              bar so the rail is always easy to restore without overlapping page content. */}
          {sidebarCollapsed && onReopenSidebar && (
            <button
              type="button"
              onClick={onReopenSidebar}
              aria-expanded={!sidebarCollapsed}
              aria-controls="app-sidebar"
              aria-label={t('nav.openSidebar')}
              title={t('nav.openSidebar')}
              className="hidden h-9 w-9 shrink-0 place-items-center rounded-lg border border-line/80 bg-raised/60 text-dim transition-colors duration-150 hover:border-accent/40 hover:bg-raised-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none md:grid"
            >
              <PanelLeftOpenIcon size={17} />
            </button>
          )}

          {/* Search: icon button on mobile, and on desktop only when the sidebar (which owns the
              Search item) is collapsed. Tapping it opens the search screen. */}
          <button
            type="button"
            onClick={() => useUi.getState().openLibrary()}
            aria-label={t('search.title')}
            title={t('search.title')}
            className={`hairline ml-auto h-9 w-9 shrink-0 touch-manipulation select-none place-items-center rounded-full text-dim transition-colors duration-150 hover:border-accent/45 hover:bg-raised-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
              sidebarCollapsed ? 'grid' : 'grid md:hidden'
            }`}
          >
            <SearchIcon size={17} />
          </button>
        </div>
      </div>
    </header>
  )
}
