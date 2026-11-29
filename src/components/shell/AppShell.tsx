import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useEffect } from 'react'
import { PlayerBar } from '@/components/player/PlayerBar'
import { usePlayer } from '@/store/player'
import { Header } from '@/components/shell/Header'
import { CONTAINER } from '@/components/shell/layout'
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts'
import { useSwipe } from '@/hooks/useSwipe'
import { initDurations } from '@/store/durations'
import { DropOverlay } from '@/components/import/DropOverlay'
import { ImportToast } from '@/components/import/ImportToast'
import { useLocalTracks } from '@/store/localTracks'

// Horizontal order of the two primary tabs, matching the header segmented control.
const TABS = ['/', '/albums']

export function AppShell() {
  const hasTrack = usePlayer((s) => s.current !== null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useGlobalShortcuts()
  initDurations()

  // Swipe between Library and Albums only while one of them is showing; `navigate` keeps the
  // URL and the header tabs in sync, and view data lives in the stores so nothing is lost.
  const tabSwipe = useSwipe({
    threshold: 64,
    // Leave text inputs and sliders alone so selecting text never flips tabs.
    canStart: (target) =>
      !(target instanceof Element && target.closest('input, textarea, [role="slider"]')),
    onSwipe: (direction) => {
      const index = TABS.indexOf(pathname)
      if (index === -1) return
      const next = direction === 'left' ? index + 1 : index - 1
      if (next >= 0 && next < TABS.length) navigate(TABS[next])
    },
  })

  useEffect(() => {
    initDurations()
    void useLocalTracks.getState().init() // [6] load imported tracks from IndexedDB
  }, [])
  return (
    <div className="flex h-dvh flex-col">
      <Header />
      {/* Only the content scrolls; header and player bar stay put. */}
      <main
        onTouchStart={tabSwipe.onTouchStart}
        onTouchEnd={tabSwipe.onTouchEnd}
        className={`min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain ${
          hasTrack ? 'pb-[calc(var(--spacing-player)+env(safe-area-inset-bottom)+1rem)]' : 'pb-8'
        }`}
      >
        <div className={CONTAINER}>
          <Outlet />
        </div>
      </main>
      <PlayerBar />
      <DropOverlay />
      <ImportToast />
    </div>
  )
}