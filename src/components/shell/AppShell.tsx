import { Outlet, useLocation, useNavigationType, useNavigate } from 'react-router-dom'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { PlayerBar } from '@/components/player/PlayerBar'
import { usePlayer } from '@/store/player'
import { Header } from '@/components/shell/Header'
import { Sidebar } from '@/components/shell/Sidebar'
import { BottomNav } from '@/components/shell/BottomNav'
import { CHAT_CONTAINER, CONTAINER } from '@/components/shell/layout'
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts'
import { useSwipe } from '@/hooks/useSwipe'
import { navigateBack } from '@/lib/nav'
import { initDurations } from '@/store/durations'
import { DropOverlay } from '@/components/import/DropOverlay'
import { ImportToast } from '@/components/import/ImportToast'
import { SyncToast } from '@/components/shell/SyncToast'
import { ErrorBoundary } from '@/components/shell/ErrorBoundary'
import { SeasonalSnow } from '@/components/search/SeasonalSnow'
import { TrackDeepLink } from '@/components/shell/TrackDeepLink'
import { GuessGame } from '@/components/game/GuessGame'
import { Onboarding } from '@/components/onboarding/Onboarding'
// The favorite-artists picker loads on demand so its artwork helpers stay out of the main chunk.
const ArtistOnboarding = lazy(() =>
  import('@/components/onboarding/ArtistOnboarding').then((m) => ({ default: m.ArtistOnboarding })),
)
import { AuthSheet } from '@/components/auth/AuthSheet'
import { KeyboardShortcuts } from '@/components/shell/KeyboardShortcuts'
import { useLocalTracks } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useSettings } from '@/store/settings'
import { getEffectSelection } from '@/lib/seasonal'

// Horizontal swipe order for the two music tabs (Home ↔ Library). The Hub and Profile
// destinations are reached from the sidebar or the bottom navigation bar.
const TABS = ['/', '/albums']

/** Remembers the desktop sidebar collapse choice across visits. */
const SIDEBAR_KEY = 'monolith:sidebar-collapsed:v1'

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === '1'
  } catch {
    return false
  }
}

export function AppShell() {
  const hasTrack = usePlayer((s) => s.current !== null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed)
  const updateSidebar = (collapsed: boolean) => {
    setSidebarCollapsed(collapsed)
    try {
      if (collapsed) window.localStorage.setItem(SIDEBAR_KEY, '1')
      else window.localStorage.removeItem(SIDEBAR_KEY)
    } catch {
      // Storage blocked: the toggle still works for this session.
    }
  }
  const navigate = useNavigate()
  const location = useLocation()
  const { pathname } = location
  // The shell's own scroller; it keeps its position across route changes, so it must be reset.
  const mainRef = useRef<HTMLElement>(null)
  const navigationType = useNavigationType()
  // Scroll offset of each history entry, so going back restores where the user left the list.
  const scrollMemory = useRef(new Map<string, number>())
  useGlobalShortcuts()

  // Automatic seasonal effects: one global layer for every screen, gated by the calendar date and
  // the Settings toggle. The date is fixed at mount; only month/day are compared, so it never goes stale.
  const seasonalEnabled = useSettings((s) => s.seasonalSnow)
  const holidayEnabled = useSettings((s) => s.holidayEffects)
  const [snowDate] = useState(() => new Date())
  const seasonal = useMemo(
    () => getEffectSelection(snowDate, seasonalEnabled, holidayEnabled, 'en'),
    [snowDate, seasonalEnabled, holidayEnabled],
  )

  // The player bar stays visible on every view, including Home, so playback controls and progress
  // are always in one predictable place.
  const showPlayerBar = hasTrack
  // The artist page is a full-bleed hero: the navbar is hidden so the banner reaches the top edge,
  // and the floating back button inside ArtistView handles navigation instead.
  const onArtistRoute = pathname.startsWith('/artists/')

  // One horizontal gesture for the whole shell. On the two primary tabs a left/right swipe flips
  // between Library and Albums; on any sub-view (album, playlist, artist, saved, settings …) a right
  // swipe is the "Back" action, so a long list never forces a scroll back to the top just to leave.
  // `navigate` keeps the URL and the header tabs in sync, and view data lives in the stores.
  const navSwipe = useSwipe({
    threshold: 64,
    // Leave text inputs, sliders and horizontal shelves alone so they never flip tabs or go back.
    canStart: (target) =>
      !(target instanceof Element && target.closest('input, textarea, [role="slider"], [data-no-swipe]')),
    onSwipe: (direction) => {
      const index = TABS.indexOf(pathname)
      if (index !== -1) {
        const next = direction === 'left' ? index + 1 : index - 1
        if (next >= 0 && next < TABS.length) navigate(TABS[next])
        return
      }
      // Sub-view: only a right swipe leaves the view, matching the on-screen "Back" button.
      if (direction === 'right') navigateBack(navigate, location, '/')
    },
  })

  useEffect(() => {
    initDurations()
    void useLocalTracks.getState().init() // [6] load imported tracks from IndexedDB
    void useOnlineTracks.getState().init() // [7] load saved online tracks; never seed a new visitor
  }, [])

  // Remember how far the shell scroller was down for the current history entry.
  useEffect(() => {
    const main = mainRef.current
    if (!main) return
    const key = location.key
    const memory = scrollMemory.current
    const remember = () => memory.set(key, main.scrollTop)
    remember()
    main.addEventListener('scroll', remember, { passive: true })
    return () => {
      main.removeEventListener('scroll', remember)
      memory.set(key, main.scrollTop)
    }
  }, [location.key])

  // A fresh navigation opens at the very top, so a detail view such as /artists/:name never opens
  // scrolled midway down from the previous screen. Going back (POP) restores the offset that the
  // previous history entry had, keeping the list, search results or discovery section in place.
  useEffect(() => {
    const top = navigationType === 'POP' ? (scrollMemory.current.get(location.key) ?? 0) : 0
    mainRef.current?.scrollTo({ top, left: 0, behavior: 'instant' })
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [location.key, navigationType])

  return (
    <div
      className="app-dvh flex animate-fade flex-col overflow-x-hidden md:flex-row"
      style={
        sidebarCollapsed
          ? ({ '--sidebar-width': 'var(--sidebar-rail-width)' } as CSSProperties)
          : undefined
      }
    >
      {/* Seasonal effects: fixed, pointer-events-none layer that drifts across every screen. */}
      {seasonal && <SeasonalSnow active motif={seasonal.motif} />}
      {/* Desktop (md+): navigation sidebar that collapses into a compact icon rail. Hidden on mobile. */}
      <Sidebar
        collapsed={sidebarCollapsed}
        onCollapse={() => updateSidebar(true)}
        onExpand={() => updateSidebar(false)}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The top bar lives inside the scroller, so it scrolls away with the page instead of
            staying fixed. Only navigation and the player stay put. The bottom padding clears the
            mini player, the flexible bottom navigation bar and the safe-area inset so no card is
            clipped at the end of a view. */}
        <main
          ref={mainRef}
          onTouchStart={navSwipe.onTouchStart}
          onTouchEnd={navSwipe.onTouchEnd}
          className={`min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain transition-[padding-bottom] duration-300 ease-out motion-reduce:transition-none ${
            showPlayerBar
              ? 'pb-[calc(var(--spacing-player)+var(--spacing-nav)+env(safe-area-inset-bottom)+2rem)] md:pb-[calc(var(--spacing-player)+2.5rem)]'
              : 'pb-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+1.5rem)] md:pb-14'
          }`}
        >
          {!onArtistRoute && <Header />}
          <div className={pathname.startsWith('/chat') ? CHAT_CONTAINER : CONTAINER}>
            {/* A view crash shows a localized fallback; navigating elsewhere clears it. Each route
                re-mounts this wrapper, so the new view plays one short fade and settle. */}
            <div key={pathname} className="animate-view min-w-0 motion-reduce:animate-none">
              <ErrorBoundary resetKey={location.key}>
                <Outlet />
              </ErrorBoundary>
            </div>
          </div>
        </main>
      </div>
      {/* Mobile (< md): fixed 4-item bottom navigation bar. */}
      <BottomNav />
      <PlayerBar hidden={!showPlayerBar} />
      <DropOverlay />
      <GuessGame />
      <Onboarding />
      <Suspense fallback={null}>
        <ArtistOnboarding />
      </Suspense>
      <KeyboardShortcuts />
      <AuthSheet />
      <ImportToast />
      <SyncToast />
      <TrackDeepLink />
    </div>
  )
}