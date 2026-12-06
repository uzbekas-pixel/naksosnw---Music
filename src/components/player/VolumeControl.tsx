import { VolumeIcon, VolumeMuteIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { Slider } from '@/components/ui/Slider'
import { useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'

export function VolumeControl() {
  const t = useT()
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  const setVolume = usePlayer((s) => s.setVolume)
  const toggleMute = usePlayer((s) => s.toggleMute)
  const shown = muted ? 0 : volume

  const apply = (v: number | null) => {
    if (v !== null) setVolume(v)
  }

  return (
    <div className="flex w-32 items-center gap-1">
      <IconButton size="sm" label={muted ? t('action.unmute') : t('action.mute')} onClick={toggleMute}>
        {shown === 0 ? <VolumeMuteIcon size={16} /> : <VolumeIcon size={16} />}
      </IconButton>
      <Slider
        compact
        label={t('action.volume')}
        value={shown}
        valueText={`${Math.round(shown * 100)}%`}
        onScrub={apply}
        onCommit={apply}
      />
    </div>
  )
}