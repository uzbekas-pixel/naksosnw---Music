import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useRef, type TouchEvent } from 'react'
import { PlayerBar } from '@/components/player/PlayerBar'
import { usePlayer } from '@/store/player'
import { Header } from '@/components/shell/Header'
import { CONTAINER } from '@/components/shell/layout'
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts'
import { initDurations } from '@/store/durations'
import { DropOverlay } from '@/components/import/DropOverlay'
import { ImportToast } from '@/components/import/ImportToast'
import { useLocalTracks } from '@/store/localTracks'

const SWIPE_THRESHOLD = 50 // px before a drag counts as a horizontal swipe

export function AppShell() {
  const hasTrack = usePlayer((s) => s.current !== null)
  const location = useLocation()
  const navigate = useNavigate()
  useGlobalShortcuts()
  initDurations()

  // Mobile swipe between the Library (/) and Albums (/albums) tabs.
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0]
    touchStart.current = { x: t.clientX, y: t.clientY }
  }
  const onTouchEnd = (e: TouchEvent) => {
    const start = touchStart.current
    touchStart.current = null
    if (!start) return
    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    // Only trigger when the horizontal distance clearly dominates vertical movement.
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy)) return
    if (dx < 0 && location.pathname === '/') navigate('/albums')
    else if (dx > 0 && location.pathname === '/albums') navigate('/')
  }
 
  useEffect(() => {
    initDurations()
    void useLocalTracks.getState().init() // [6] load imported tracks from IndexedDB
  }, [])
  return (
    <div className="flex h-dvh flex-col">
      <Header />
      {/* Only the content scrolls; header and player bar stay put. */}
      <main
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${
          hasTrack ? 'pb-[calc(var(--spacing-player)+env(safe-area-inset-bottom)+1rem)]' : 'pb-8'
        }`}
      >
        <div className={CONTAINER}>
          {/* Subtle fade when switching between tabs / views. */}
          <div key={location.pathname} className="animate-fade motion-reduce:animate-none">
            <Outlet />
          </div>
        </div>
      </main>
      <PlayerBar />
      <DropOverlay />
      <ImportToast />
    </div>
  )
}