import { MoonIcon } from '@/components/icons-extra'
import { formatTime } from '@/lib/format'
import { useT, type Translator } from '@/lib/i18n'
import { SLEEP_PRESETS, useSleepTimer, type SleepPreset } from '@/store/sleepTimer'

function presetLabel(preset: SleepPreset, t: Translator): string {
  if (preset === 'off') return t('sleep.off')
  if (preset === 'end') return t('sleep.endOfTrack')
  return t('sleep.minutes', { n: preset })
}

/** The six quick presets, shared by the settings row and the player sheet. */
export function SleepTimerOptions({ onPick }: { onPick?: () => void }) {
  const t = useT()
  const preset = useSleepTimer((s) => s.preset)

  return (
    <div className="flex flex-wrap gap-2">
      {SLEEP_PRESETS.map((option) => {
        const active = option === preset
        return (
          <button
            key={String(option)}
            type="button"
            aria-pressed={active}
            onClick={() => {
              useSleepTimer.getState().setPreset(option)
              onPick?.()
            }}
            className={`rounded-full border px-3 py-1 text-xs transition-colors ${
              active
                ? 'border-transparent bg-raised-2 text-fg ring-1 ring-white/10'
                : 'border-line text-dim hover:text-fg'
            }`}
          >
            {presetLabel(option, t)}
          </button>
        )
      })}
    </div>
  )
}

/** Subtle live countdown; tapping it cancels the timer. Renders nothing when inactive. */
export function SleepTimerBadge({ className = '' }: { className?: string }) {
  const t = useT()
  const preset = useSleepTimer((s) => s.preset)
  const remaining = useSleepTimer((s) => s.remaining)
  const fading = useSleepTimer((s) => s.fading)

  if (preset === 'off') return null

  const label = fading
    ? t('sleep.active')
    : preset === 'end'
      ? t('sleep.endOfTrack')
      : t('sleep.remaining', { time: formatTime(remaining ?? 0) })

  return (
    <button
      type="button"
      onClick={() => useSleepTimer.getState().cancel()}
      aria-label={t('sleep.cancel')}
      title={t('sleep.cancel')}
      className={`inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-accent ring-1 ring-white/10 transition-colors hover:bg-white/[0.12] ${className}`}
    >
      <MoonIcon size={12} />
      <span className="tnum">{label}</span>
    </button>
  )
}
