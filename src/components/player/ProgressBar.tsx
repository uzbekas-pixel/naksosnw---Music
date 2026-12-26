import { useState } from 'react'
import { Slider } from '@/components/ui/Slider'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'

export function ProgressBar({ showTimes = true, compact = false }: { showTimes?: boolean; compact?: boolean }) {
  const t = useT()
  const currentTime = useProgress((s) => s.currentTime)
  const duration = useProgress((s) => s.duration)
  const bufferedEnd = useProgress((s) => s.bufferedEnd)
  const seek = usePlayer((s) => s.seek)
  // Live scrub position (0..1) while dragging; the engine is only touched on release.
  const [preview, setPreview] = useState<number | null>(null)

  const ready = duration > 0
  const shownTime = preview !== null ? preview * duration : currentTime

  return (
    <div className={`flex w-full items-center ${compact ? 'gap-2' : 'gap-3'}`}>
      {showTimes && (
        <span
          className={`tnum shrink-0 select-none text-right font-mono text-dim transition-colors duration-150 motion-reduce:transition-none ${
            compact ? 'w-11 text-[10px]' : 'w-10 text-[11px]'
          }`}
        >
          {formatTime(shownTime)}
        </span>
      )}
      <Slider
        className="flex-1"
        compact={compact}
        label={t('action.seek')}
        disabled={!ready}
        value={ready ? currentTime / duration : 0}
        buffered={ready ? bufferedEnd / duration : 0}
        step={ready ? 5 / duration : 0.05}
        valueText={t('progress.of', { current: formatTime(shownTime), total: formatTime(duration) })}
        onScrub={setPreview}
        onCommit={(v) => seek(v * duration)}
      />
      {showTimes && (
        <span
          className={`tnum shrink-0 select-none font-mono text-dim transition-colors duration-150 motion-reduce:transition-none ${
            compact ? 'w-11 text-[10px]' : 'w-10 text-[11px]'
          }`}
        >
          {formatTime(duration)}
        </span>
      )}
    </div>
  )
}

/** Non-interactive 2px line for compact surfaces (kept as a lightweight progress fallback). */
export function ProgressLine() {
  const t = useT()
  const currentTime = useProgress((s) => s.currentTime)
  const duration = useProgress((s) => s.duration)
  const bufferedEnd = useProgress((s) => s.bufferedEnd)
  const pct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0
  const buffered = duration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / duration) * 100)) : 0
  return (
    <div
      role="progressbar"
      aria-label={t('progress.of', { current: formatTime(currentTime), total: formatTime(duration) })}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className="absolute inset-x-0 top-0 h-[3px] bg-line"
    >
      <div className="absolute inset-y-0 left-0 bg-fg/15" style={{ width: `${buffered}%` }} />
      <div className="relative h-full bg-accent" style={{ width: `${pct}%` }} />
    </div>
  )
}