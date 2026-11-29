import { ShuffleIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'
import type { QueueContext, Track } from '@/data/types'

interface Props {
  label: string
  tracks: Track[]
  context: QueueContext
}

export function TrackListHeader({ label, tracks, context }: Props) {
  const t = useT()
  return (
    <div className="flex items-center justify-between py-3">
      <p className="tnum font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{label}</p>
      <button
        type="button"
        disabled={tracks.length === 0}
        onClick={() => usePlayer.getState().shufflePlay(tracks, context)}
        className="hairline inline-flex h-8 items-center gap-2 rounded-sm px-3 text-xs text-fg transition-colors hover:bg-raised-2 disabled:opacity-40"
      >
        <ShuffleIcon size={14} />
        {t('action.shuffle')}
      </button>
    </div>
  )
}