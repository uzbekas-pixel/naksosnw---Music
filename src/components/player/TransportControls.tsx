import {
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  RepeatIcon,
  RepeatOneIcon,
  SeekBackIcon,
  SeekForwardIcon,
  ShuffleIcon,
} from '@/components/icons'
import { GooeyButton } from '@/components/ui/GooeyButton'
import { IconButton } from '../ui/IconButton'
import { livePlaybackTime, usePlayer } from '@/store/player'
import { useT } from '@/lib/i18n'

type Size = 'sm' | 'md' | 'lg'

export function PlayPauseButton({ size = 'md' }: { size?: Size }) {
  const t = useT()
  const status = usePlayer((s) => s.status)
  const loading = usePlayer((s) => s.loading)
  const togglePlay = usePlayer((s) => s.togglePlay)
  const playing = status === 'playing'
  const px = size === 'lg' ? 28 : size === 'sm' ? 17 : 20
  // The compact bar size is the desktop dock's focal accent disc; other sizes stay monochrome.
  const focal = size === 'sm'

  return (
    <GooeyButton className="shrink-0">
      <button
        type="button"
        onClick={togglePlay}
        aria-label={loading ? t('player.buffering') : playing ? t('action.pause') : t('action.play')}
        aria-busy={loading || undefined}
        className={`grid shrink-0 touch-manipulation place-items-center transition-transform duration-100 active:scale-95 ${
          focal
            ? 'player-play h-9 w-9'
            : `rounded-md bg-fg text-[var(--color-base)] hover:brightness-110 ${size === 'lg' ? 'h-16 w-16' : 'h-10 w-10'}`
        }`}
      >
        <span className={playing && loading ? 'animate-pulse' : ''}>
          {playing ? <PauseIcon size={px} /> : <PlayIcon size={px} />}
        </span>
      </button>
    </GooeyButton>
  )
}

/** Quick ±10 second jump, usable from the Smart Bar and the full player controls. */
export function SeekButton({ direction, size = 'md' }: { direction: 'back' | 'forward'; size?: Size }) {
  const t = useT()
  const px = size === 'lg' ? 22 : size === 'sm' ? 15 : 18
  return (
    <IconButton
      size={size}
      label={direction === 'back' ? t('action.seekBack') : t('action.seekForward')}
      onClick={() => {
        const player = usePlayer.getState()
        const delta = direction === 'back' ? -10 : 10
        player.seek(Math.max(0, livePlaybackTime() + delta))
      }}
    >
      {direction === 'back' ? <SeekBackIcon size={px} /> : <SeekForwardIcon size={px} />}
    </IconButton>
  )
}

export function TransportControls({ size = 'md', showSeek = false }: { size?: Size; showSeek?: boolean }) {
  const t = useT()
  const shuffle = usePlayer((s) => s.shuffle)
  const repeat = usePlayer((s) => s.repeat)
  const next = usePlayer((s) => s.next)
  const prev = usePlayer((s) => s.prev)
  const toggleShuffle = usePlayer((s) => s.toggleShuffle)
  const cycleRepeat = usePlayer((s) => s.cycleRepeat)
  const px = size === 'lg' ? 24 : size === 'sm' ? 16 : 18

  return (
    <div className={`flex items-center ${size === 'lg' ? 'gap-3' : size === 'sm' ? 'gap-0.5' : 'gap-1'}`}>
      <IconButton size={size} label={t('action.shuffle')} active={shuffle} aria-pressed={shuffle} onClick={toggleShuffle}>
        <ShuffleIcon size={px} />
      </IconButton>
      {showSeek && <SeekButton direction="back" size={size} />}
      <IconButton size={size} label={t('action.previous')} onClick={prev}>
        <PrevIcon size={px} />
      </IconButton>
      <PlayPauseButton size={size} />
      <IconButton size={size} label={t('action.next')} onClick={next}>
        <NextIcon size={px} />
      </IconButton>
      {showSeek && <SeekButton direction="forward" size={size} />}
      <IconButton size={size} label={t('action.repeat', { mode: t(`repeat.${repeat}`) })} active={repeat !== 'off'} onClick={cycleRepeat}>
        {repeat === 'one' ? <RepeatOneIcon size={px} /> : <RepeatIcon size={px} />}
      </IconButton>
    </div>
  )
}