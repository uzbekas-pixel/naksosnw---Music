import { useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { seededPeaks, WAVE_BAR_COUNT } from '@/services/voiceWaveform'

/** Bars actually drawn per waveform. Fewer bars than analysis samples keep mobile bars readable. */
const VISIBLE_BARS = 32

/** Resample the analysed peaks down to the visible bar count (average per bucket). */
function resample(peaks: readonly number[], count: number): number[] {
  if (peaks.length === 0) return []
  if (peaks.length <= count) return [...peaks]
  const out: number[] = []
  const size = peaks.length / count
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * size)
    const end = Math.max(start + 1, Math.floor((i + 1) * size))
    let sum = 0
    let n = 0
    for (let j = start; j < end && j < peaks.length; j++) {
      sum += peaks[j]
      n += 1
    }
    out.push(n > 0 ? sum / n : 0)
  }
  return out
}

/** Give bars a natural silhouette: gentle min height and normalised curve. */
function shapeBars(peaks: readonly number[]): number[] {
  const max = Math.max(...peaks, 0.0001)
  return peaks.map((value, index) => {
    const normalised = Math.min(1, Math.max(0, value / max))
    // Ease into a soft mid-range curve so small peaks stay visible and tall peaks are not spiky.
    const curved = 0.24 + Math.pow(normalised, 0.78) * 0.76
    // Slight alternation avoids a ruler-flat top on quiet recordings.
    const wave = 1 + Math.sin(index * 0.9) * 0.04
    return Math.min(1, curved * wave)
  })
}

/**
 * Voice-message waveform: rounded bars with natural heights, accent tint for the played part and
 * muted tone for the remainder. Click, drag or arrow keys scrub the recording. The component fills
 * its width without overflowing and never renders a second audio source.
 */
export function VoiceWaveform({
  pct,
  peaks,
  seed,
  onScrub,
  label,
  className = 'h-7',
}: {
  pct: number
  peaks?: readonly number[]
  seed?: string
  onScrub?: (ratio: number) => void
  label?: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const interactive = Boolean(onScrub)
  const bars = useMemo(() => {
    const raw = peaks && peaks.length > 0 ? resample(peaks, VISIBLE_BARS) : seededPeaks(seed ?? 'voice-note', WAVE_BAR_COUNT)
    const sized = raw.length > VISIBLE_BARS ? resample(raw, VISIBLE_BARS) : raw
    return shapeBars(sized)
  }, [peaks, seed])
  const clampedPct = Math.min(100, Math.max(0, pct))

  const ratioFromX = (clientX: number) => {
    const el = ref.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return 0
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!onScrub) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    onScrub(ratioFromX(e.clientX))
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!onScrub || e.buttons !== 1) return
    onScrub(ratioFromX(e.clientX))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onScrub) return
    const step = e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowLeft' ? -0.05 : 0
    if (step === 0) return
    e.preventDefault()
    onScrub(Math.min(1, Math.max(0, clampedPct / 100 + step)))
  }

  return (
    <div
      ref={ref}
      {...(interactive
        ? {
            role: 'slider',
            tabIndex: 0,
            'aria-label': label,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': Math.round(clampedPct),
            onPointerDown,
            onPointerMove,
            onKeyDown,
          }
        : { 'aria-hidden': true })}
      className={`relative flex w-full min-w-0 items-center gap-[2px] overflow-hidden ${className} ${
        interactive
          ? 'cursor-pointer touch-none select-none focus-visible:rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80'
          : ''
      }`}
    >
      {bars.map((h, i) => {
        const played = ((i + 0.5) / bars.length) * 100 <= clampedPct
        return (
          <span
            key={i}
            aria-hidden="true"
            className={`min-w-0 flex-1 basis-0 rounded-full transition-[background-color,opacity] duration-150 motion-reduce:transition-none ${
              played ? 'bg-accent' : 'bg-fg/20'
            }`}
            style={{ height: `${Math.round(h * 100)}%`, minHeight: '18%' }}
          />
        )
      })}
    </div>
  )
}
