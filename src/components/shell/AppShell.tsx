import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useRef } from 'react'
import { PlayerBar } from '@/components/player/PlayerBar'
import { usePlayer } from '@/store/player'
import { Header } from '@/components/shell/Header'
import { CONTAINER } from '@/components/shell/layout'
import { LibraryDrawer } from '@/components/library/LibraryDrawer'
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts'
import { useSwipe } from '@/hooks/useSwipe'
import { navigateBack } from '@/lib/nav'
import { initDurations } from '@/store/durations'
import { DropOverlay } from '@/components/import/DropOverlay'
import { AddTracksFab } from '@/components/import/AddTracksFab'
import { ImportToast } from '@/components/import/ImportToast'
import { GuessGame } from '@/components/game/GuessGame'
import { Onboarding } from '@/components/onboarding/Onboarding'
import { ProfileSheet } from '@/components/profile/ProfileSheet'
import { AuthSheet } from '@/components/auth/AuthSheet'
import { KeyboardShortcuts } from '@/components/shell/KeyboardShortcuts'
import { useLocalTracks } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'

// Horizontal order of the two primary tabs, matching the header segmented control.
const TABS = ['/', '/albums']

export function AppShell() {
  const hasTrack = usePlayer((s) => s.current !== null)
  const navigate = useNavigate()
  const location = useLocation()
  const { pathname } = location
  // The shell's own scroller; it keeps its position across route changes, so it must be reset.
  const mainRef = useRef<HTMLElement>(null)
  useGlobalShortcuts()

  // The home hero card is a full player on its own, so the bottom bar would only duplicate it there.
  const onHeroRoute = pathname === '/'
  const showPlayerBar = hasTrack && !onHeroRoute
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
    // The online seed is a network fetch; tying it to a controller means the shell's unmount
    // (a dev hot reload, a teardown) cancels it instead of leaving the request in flight.
    const online = new AbortController()
    void useLocalTracks.getState().init() // [6] load imported tracks from IndexedDB
    void useOnlineTracks.getState().init(online.signal) // [7] load discovered tracks, or seed the chart on a first run
    return () => online.abort()
  }, [])

  // Every route opens at the very top. Reset the shell's scroll container (and the window, in case
  // the page ever scrolls instead) whenever the path changes, so a detail view such as
  // /artists/:name never opens scrolled midway down from the previous screen.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [pathname])

  return (
    <div className="flex h-dvh animate-fade flex-col">
      {!onArtistRoute && <Header />}
      {/* Only the content scrolls; header and player bar stay put. */}
      <main
        ref={mainRef}
        onTouchStart={navSwipe.onTouchStart}
        onTouchEnd={navSwipe.onTouchEnd}
        className={`min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain transition-[padding-bottom] duration-300 ease-out motion-reduce:transition-none ${
          showPlayerBar ? 'pb-[calc(var(--spacing-player)+env(safe-area-inset-bottom)+1rem)]' : 'pb-8'
        }`}
      >
        <div className={CONTAINER}>
          <Outlet />
        </div>
      </main>
      <PlayerBar hidden={!showPlayerBar} />
      <AddTracksFab raised={showPlayerBar} />
      <LibraryDrawer />
      <DropOverlay />
      <GuessGame />
      <Onboarding />
      <KeyboardShortcuts />
      <ProfileSheet />
      <AuthSheet />
      <ImportToast />
    </div>
  )
}