import { NextIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, RepeatOneIcon, ShuffleIcon } from '@/components/icons'
import { GooeyButton } from '@/components/ui/GooeyButton'
import { IconButton } from '../ui/IconButton'
import { usePlayer } from '@/store/player'
import { useT } from '@/lib/i18n'

type Size = 'sm' | 'md' | 'lg'

export function PlayPauseButton({ size = 'md' }: { size?: Size }) {
  const t = useT()
  const status = usePlayer((s) => s.status)
  const loading = usePlayer((s) => s.loading)
  const togglePlay = usePlayer((s) => s.togglePlay)
  const playing = status === 'playing'
  const px = size === 'lg' ? 28 : size === 'sm' ? 16 : 20

  return (
    <GooeyButton className="shrink-0">
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? t('action.pause') : t('action.play')}
        className={`grid shrink-0 place-items-center rounded-md bg-fg text-[var(--color-base)] transition-transform duration-100 hover:brightness-110 active:scale-95 ${
          size === 'lg' ? 'h-16 w-16' : size === 'sm' ? 'h-8 w-8' : 'h-10 w-10'
        }`}
      >
        <span className={playing && loading ? 'animate-pulse' : ''}>
          {playing ? <PauseIcon size={px} /> : <PlayIcon size={px} />}
        </span>
      </button>
    </GooeyButton>
  )
}

export function TransportControls({ size = 'md' }: { size?: Size }) {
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
      <IconButton size={size} label={t('action.previous')} onClick={prev}>
        <PrevIcon size={px} />
      </IconButton>
      <PlayPauseButton size={size} />
      <IconButton size={size} label={t('action.next')} onClick={next}>
        <NextIcon size={px} />
      </IconButton>
      <IconButton size={size} label={t('action.repeat', { mode: t(`repeat.${repeat}`) })} active={repeat !== 'off'} onClick={cycleRepeat}>
        {repeat === 'one' ? <RepeatOneIcon size={px} /> : <RepeatIcon size={px} />}
      </IconButton>
    </div>
  )
}