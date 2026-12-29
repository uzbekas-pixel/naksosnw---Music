import { audioGraphAllowed, EQ_FREQUENCIES, EQ_MAX_DB, EQ_MIN_DB } from '@/audio/graph'
import { useT, type TKey } from '@/lib/i18n'
import { useSettings, type EqPreset } from '@/store/settings'
import {
  AcousticProfileControls,
  AmbientMixerControls,
  AudioBalanceControls,
  TrimSilenceToggle,
} from '@/components/settings/SoundExtras'

const BAND_LABELS: readonly TKey[] = [
  'eq.band60',
  'eq.band230',
  'eq.band910',
  'eq.band3600',
  'eq.band14000',
]

const PRESET_OPTIONS: { value: EqPreset; labelKey: TKey }[] = [
  { value: 'flat', labelKey: 'eq.flat' },
  { value: 'bassBoost', labelKey: 'eq.bassBoost' },
  { value: 'vocal', labelKey: 'eq.vocal' },
  { value: 'pop', labelKey: 'eq.pop' },
  { value: 'rock', labelKey: 'eq.rock' },
  { value: 'electronic', labelKey: 'eq.electronic' },
  { value: 'custom', labelKey: 'eq.custom' },
]

/** Five-band equalizer: preset chips plus per-band sliders (-12..+12 dB). */
export function EqualizerPanel() {
  const t = useT()
  const preset = useSettings((s) => s.eqPreset)
  const gains = useSettings((s) => s.eqGains)
  const setPreset = useSettings((s) => s.setEqPreset)
  const setGain = useSettings((s) => s.setEqGain)
  // Phones / cross-origin libraries bypass the Web Audio graph, so the EQ has nothing to act on.
  const allowed = audioGraphAllowed()

  return (
    <div className="space-y-4">
      {!allowed && (
        <p className="rounded-sm border border-line bg-fg/[0.03] px-3 py-2 text-xs leading-relaxed text-dim">
          {t('audio.desktopOnly')}
        </p>
      )}
      <div className="space-y-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('eq.preset')}</p>
        <div className="flex flex-wrap gap-2">
          {PRESET_OPTIONS.map((option) => {
            const active = option.value === preset
            return (
              <button
                key={option.value}
                type="button"
                disabled={!allowed}
                aria-pressed={active}
                onClick={() => setPreset(option.value)}
                className={`rounded-full border px-3 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? 'border-transparent bg-raised-2 text-fg ring-1 ring-fg/10'
                    : 'border-line text-dim hover:text-fg'
                }`}
              >
                {t(option.labelKey)}
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-2.5">
        {EQ_FREQUENCIES.map((freq, index) => {
          const value = gains[index] ?? 0
          const label = t(BAND_LABELS[index])
          return (
            <div key={freq} className="flex items-center gap-3">
              <span className="w-14 shrink-0 font-mono text-[11px] text-dim">{label}</span>
              <input
                type="range"
                min={EQ_MIN_DB}
                max={EQ_MAX_DB}
                step={1}
                value={value}
                disabled={!allowed}
                aria-label={t('eq.gainAria', { band: label })}
                onChange={(e) => setGain(index, Number(e.target.value))}
                className="w-full accent-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-40"
              />
              <span className="tnum w-14 shrink-0 text-right text-[11px] text-dim">
                {value > 0 ? `+${value}` : value} dB
              </span>
            </div>
          )
        })}
      </div>

      <div className="space-y-1 border-t border-line pt-3">
        <AcousticProfileControls />
      </div>

      <div className="space-y-1 border-t border-line pt-3">
        <div className="px-4 font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('balance.title')}</div>
        <AudioBalanceControls />
      </div>

      <div className="border-t border-line pt-3">
        <TrimSilenceToggle />
      </div>

      <div className="space-y-1 border-t border-line pt-3">
        <AmbientMixerControls />
      </div>
    </div>
  )
}
