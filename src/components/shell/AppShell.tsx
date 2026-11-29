import { Outlet } from 'react-router-dom'
import { useEffect } from 'react'
import { PlayerBar } from '@/components/player/PlayerBar'
import { usePlayer } from '@/store/player'
import { Header } from '@/components/shell/Header'
import { CONTAINER } from '@/components/shell/layout'
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts'
import { initDurations } from '@/store/durations'
import { DropOverlay } from '@/components/import/DropOverlay'
import { ImportToast } from '@/components/import/ImportToast'
import { useLocalTracks } from '@/store/localTracks'

export function AppShell() {
  const hasTrack = usePlayer((s) => s.current !== null)
  useGlobalShortcuts()
  initDurations()

  useEffect(() => {
    initDurations()
    void useLocalTracks.getState().init() // [6] load imported tracks from IndexedDB
  }, [])
  return (
    <div className="flex h-dvh flex-col">
      <Header />
      {/* Only the content scrolls; header and player bar stay put. */}
      <main
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${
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