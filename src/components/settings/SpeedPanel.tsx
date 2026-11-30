import { useState } from 'react'
import { renderModifiedTrack } from '@/audio/export'
import { DownloadIcon, ResetIcon } from '@/components/icons-extra'
import { useT, type TKey } from '@/lib/i18n'
import { useLocalTracks } from '@/store/localTracks'
import { usePlayer } from '@/store/player'
import { SPEED_MAX, SPEED_MIN, SPEED_STEP, useSettings, type VibePreset } from '@/store/settings'

const PRESETS: { value: Exclude<VibePreset, 'custom'>; labelKey: TKey }[] = [
  { value: 'normal', labelKey: 'speed.normal' },
  { value: 'slowed', labelKey: 'speed.slowed' },
  { value: 'nightcore', labelKey: 'speed.nightcore' },
]

/** Minimal switch used for the "preserve pitch" flag. */
function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
        checked ? 'justify-end bg-[var(--color-accent)]' : 'justify-start bg-fg/15'
      }`}
    >
      <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
    </button>
  )
}

function SectionLabel({ children }: { children: string }) {
  return <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{children}</span>
}

/** Playback speed / pitch control plus the one-tap vibe presets, reverb amount and WAV export. */
export function SpeedPanel() {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const playbackRate = useSettings((s) => s.playbackRate)
  const preservesPitch = useSettings((s) => s.preservesPitch)
  const reverbMix = useSettings((s) => s.reverbMix)
  const vibePreset = useSettings((s) => s.vibePreset)
  const setVibePreset = useSettings((s) => s.setVibePreset)
  const setPlaybackRate = useSettings((s) => s.setPlaybackRate)
  const setPreservesPitch = useSettings((s) => s.setPreservesPitch)
  const setReverbMix = useSettings((s) => s.setReverbMix)
  const [busy, setBusy] = useState(false)

  const reverbPercent = Math.round(reverbMix * 100)

  const handleDownload = async () => {
    if (!current || busy) return
    setBusy(true)
    try {
      const name = await renderModifiedTrack({
        src: current.src,
        title: current.title,
        rate: playbackRate,
        reverbMix,
      })
      useLocalTracks.getState().notify('ok', t('speed.downloadDone', { name }))
    } catch {
      useLocalTracks.getState().notify('error', t('speed.downloadFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <p className="text-xs text-dim">{t('speed.hint')}</p>

      <div className="space-y-2">
        <SectionLabel>{t('speed.preset')}</SectionLabel>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((option) => {
            const active = option.value === vibePreset
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => setVibePreset(option.value)}
                className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                  active
                    ? 'border-transparent bg-raised-2 text-fg ring-1 ring-fg/10'
                    : 'border-line text-dim hover:text-fg'
                }`}
              >
                {t(option.labelKey)}
              </button>
            )
          })}
          {vibePreset === 'custom' && (
            <span className="rounded-full border border-transparent bg-raised-2 px-3 py-1 text-xs text-dim ring-1 ring-fg/10">
              {t('speed.custom')}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <SectionLabel>{t('speed.rate')}</SectionLabel>
          <div className="flex shrink-0 items-center gap-2">
            <span className="tnum text-xs text-fg">{playbackRate.toFixed(2)}x</span>
            <button
              type="button"
              onClick={() => setPlaybackRate(1)}
              className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] text-dim transition-colors hover:text-fg"
            >
              <ResetIcon size={12} />
              {t('speed.reset')}
            </button>
          </div>
        </div>
        <input
          type="range"
          min={SPEED_MIN}
          max={SPEED_MAX}
          step={SPEED_STEP}
          value={playbackRate}
          aria-label={t('speed.rateAria')}
          onChange={(e) => setPlaybackRate(Number(e.target.value))}
          className="w-full accent-[var(--color-accent)]"
        />
      </div>

      <div className="flex items-center justify-between gap-4 rounded-sm bg-fg/[0.03] px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-fg">{t('speed.preservePitch')}</p>
          <p className="mt-0.5 text-xs leading-snug text-dim">{t('speed.preservePitchHint')}</p>
        </div>
        <Toggle checked={preservesPitch} onChange={setPreservesPitch} label={t('speed.preservePitch')} />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <SectionLabel>{t('speed.reverb')}</SectionLabel>
          <span className="tnum shrink-0 text-xs text-dim">{reverbPercent}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={reverbPercent}
          aria-label={t('speed.reverbAria')}
          onChange={(e) => setReverbMix(Number(e.target.value) / 100)}
          className="w-full accent-[var(--color-accent)]"
        />
      </div>

      <div className="space-y-2 border-t border-line pt-4">
        <button
          type="button"
          disabled={!current || busy}
          onClick={() => void handleDownload()}
          className="flex w-full items-center justify-center gap-2 rounded-sm border border-line bg-raised-2 px-3 py-2.5 text-sm text-fg transition-colors hover:bg-fg/10 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <DownloadIcon size={16} />
          {busy ? t('speed.downloading') : t('speed.download')}
        </button>
      </div>
    </div>
  )
}
