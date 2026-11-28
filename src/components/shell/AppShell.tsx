import { Outlet } from 'react-router-dom'
import { PlayerBar } from '../player/PlayerBar'
import { usePlayer } from '@/store/player'
import { Header } from './Header'
import { CONTAINER } from './layout'

export function AppShell() {
  const hasTrack = usePlayer((s) => s.current !== null)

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
    </div>
  )
}