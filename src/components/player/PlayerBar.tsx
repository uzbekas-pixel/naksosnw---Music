import { useCallback, useState } from 'react'
import { ListIcon } from '@/components/icons'
import { EqualizerPanel } from '@/components/settings/EqualizerPanel'
import { SpeedPanel } from '@/components/settings/SpeedPanel'
import { IconButton } from '@/components/ui/IconButton'
import { useSwipe } from '@/hooks/useSwipe'
import { useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'
import { useUi } from '@/store/ui'
import type { Track } from '@/data/types'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
import { NowPlayingModal } from './NowPlayingModal'
import { QualityOptions, ToolSheet } from './PlayerTools'
import { ProgressBar, ProgressLine } from './ProgressBar'
import { QueueSheet } from './QueueSheet'
import { SleepTimerBadge, SleepTimerOptions } from './SleepTimer'
import { PlayPauseButton, TransportControls } from './TransportControls'
import { VolumeControl } from './VolumeControl'

function TrackText({ track }: { track: Track }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="block truncate text-sm text-fg">{track.title}</span>
      <span className="block truncate text-xs text-dim">{track.artist}</span>
    </span>
  )
}

export function PlayerBar({ hidden = false }: { hidden?: boolean }) {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const open = useUi((s) => s.nowPlayingOpen)
  const openNowPlaying = useUi((s) => s.openNowPlaying)
  // Listening history lives in the ui store so the profile modal can open it too.
  const queueOpen = useUi((s) => s.queueOpen)
  const [eqOpen, setEqOpen] = useState(false)
  const [speedOpen, setSpeedOpen] = useState(false)
  const [qualityOpen, setQualityOpen] = useState(false)
  const [sleepOpen, setSleepOpen] = useState(false)
  const close = useCallback(() => {
    useUi.getState().closeNowPlaying()
    useUi.getState().closeQueue()
    setEqOpen(false)
    setSpeedOpen(false)
    setQualityOpen(false)
    setSleepOpen(false)
  }, [])

  // Mobile: swipe the mini-bar to change tracks without expanding the full player.
  const swipe = useSwipe({
    onSwipe: (direction) => {
      const player = usePlayer.getState()
      if (direction === 'left') player.next()
      else player.prev()
    },
  })

  if (!current) return null

  return (
    <>
      <div
        role="region"
        aria-label={t('player.region')}
        aria-hidden={hidden || undefined}
        inert={hidden}
        className={`backdrop-glass bg-raised pb-safe fixed inset-x-0 bottom-0 z-30 overflow-hidden transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          hidden ? 'pointer-events-none translate-y-full' : 'translate-y-0'
        }`}
      >
        {/* Mobile: mini-bar. Tap to expand, swipe left/right to skip. */}
        <div
          className="relative touch-pan-y md:hidden"
          onTouchStart={swipe.onTouchStart}
          onTouchEnd={swipe.onTouchEnd}
        >
          <ProgressLine />
          <div className="flex items-center gap-1 px-3 py-2.5">
            <button
              type="button"
              onClick={() => {
                if (swipe.takeSwipe()) return // a swipe already changed the track
                openNowPlaying()
              }}
              aria-label={t('player.openNowPlaying')}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <Artwork track={current} className="h-11 w-11 shrink-0" />
              <TrackText track={current} />
            </button>
            <LikeButton trackId={current.id} />
            <PlayPauseButton />
          </div>
        </div>

        {/* Desktop: info | scrubber + transport | volume + queue. Slim, padding-driven row so it
            reads like a modern Spotify/Apple-Music bar: 40px artwork, compact scrubber above the
            controls, and matched compact icon sizes on both flanks. */}
        <div className="hidden grid-cols-[1fr_auto_1fr] items-center gap-6 px-6 py-1.5 md:grid">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={openNowPlaying}
              aria-label={t('player.openNowPlaying')}
              className="flex min-w-0 items-center gap-2.5 text-left"
            >
              <Artwork track={current} className="h-10 w-10 shrink-0" />
              <TrackText track={current} />
            </button>
            <LikeButton trackId={current.id} size="sm" />
          </div>
          <div className="flex flex-col items-center justify-center gap-1">
            <div className="w-[300px] lg:w-[420px]">
              <ProgressBar compact />
            </div>
            <TransportControls size="sm" />
          </div>
          <div className="flex items-center justify-end gap-2">
            <SleepTimerBadge />
            <VolumeControl />
            <IconButton size="sm" label={t('queue.open')} onClick={() => useUi.getState().openQueue()}>
              <ListIcon size={18} />
            </IconButton>
          </div>
        </div>
      </div>

      <NowPlayingModal
        open={open}
        onClose={close}
        onOpenQueue={() => useUi.getState().openQueue()}
        onOpenEq={() => setEqOpen(true)}
        onOpenQuality={() => setQualityOpen(true)}
        onOpenSleep={() => setSleepOpen(true)}
        onOpenSpeed={() => setSpeedOpen(true)}
      />
      <ToolSheet open={eqOpen} onClose={() => setEqOpen(false)} title={t('eq.title')}>
        <EqualizerPanel />
      </ToolSheet>
      <ToolSheet open={speedOpen} onClose={() => setSpeedOpen(false)} title={t('speed.title')}>
        <SpeedPanel />
      </ToolSheet>
      <ToolSheet open={qualityOpen} onClose={() => setQualityOpen(false)} title={t('quality.title')}>
        <QualityOptions onPick={() => setQualityOpen(false)} />
      </ToolSheet>
      <ToolSheet open={sleepOpen} onClose={() => setSleepOpen(false)} title={t('sleep.title')}>
        <SleepTimerOptions onPick={() => setSleepOpen(false)} />
      </ToolSheet>
      <QueueSheet open={queueOpen} onClose={() => useUi.getState().closeQueue()} />
    </>
  )
}
