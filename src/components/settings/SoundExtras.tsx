import { useEffect, useState, type ReactNode } from 'react'
import { CloseIcon } from '@/components/icons'
import { Switch } from '@/components/ui/Switch'
import { useT } from '@/lib/i18n'
import {
  acousticProfileSource,
  isAcousticRememberEnabled,
  resetAcousticProfileForTrack,
  setAcousticRememberEnabled,
  subscribeAcousticProfiles,
} from '@/services/acousticProfiles'
import {
  getAudioBalance,
  resetBalance,
  setBalance,
  setMonoEnabled,
  subscribeAudioBalance,
} from '@/services/audioBalance'
import {
  getAmbientMixerState,
  setAmbientEnabled,
  setAmbientFollowMusic,
  setAmbientMaster,
  setAmbientSceneVolume,
  subscribeAmbientMixer,
  type AmbienceScene,
} from '@/audio/ambientMixer'
import {
  clearOfflineCache,
  getOfflineStats,
  isOfflineAutoCacheEnabled,
  listCachedTracks,
  removeCachedById,
  setOfflineAutoCacheEnabled,
  subscribeOfflineCache,
} from '@/services/offlineCache'
import {
  getDataSaverSettings,
  setAutoCachePolicy,
  setDataSaverEnabled,
  setDeferClipsUntilTap,
  subscribeDataSaver,
  type AutoCachePolicy,
} from '@/services/dataSaver'
import { subscribeTrimSilence, isTrimEnabled, setTrimEnabled } from '@/services/trimSilence'
import { usePlayer } from '@/store/player'

/** Re-render when a service module emits a change. */
function useServiceTick(subscribe: (listener: () => void) => () => void): number {
  const [tick, setTick] = useState(0)
  useEffect(() => subscribe(() => setTick((value) => value + 1)), [subscribe])
  return tick
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-fg">{label}</span>
        {hint && <span className="mt-0.5 block text-xs leading-relaxed text-dim">{hint}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2">{children}</span>
    </div>
  )
}

function RangeRow({
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  suffix?: string
  onChange: (value: number) => void
}) {
  return (
    <div className="flex w-full items-center gap-3 px-4 py-3">
      <span className="w-24 shrink-0 truncate text-xs text-dim">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
        className="min-w-0 flex-1 accent-[var(--color-accent)]"
      />
      <span className="tnum w-12 shrink-0 text-right text-[11px] text-dim">
        {Math.round(value)}
        {suffix ?? ''}
      </span>
    </div>
  )
}

/** Acoustic profile: remember toggle, source badge and one-tap reset to global. */
export function AcousticProfileControls() {
  const t = useT()
  useServiceTick(subscribeAcousticProfiles)
  const current = usePlayer((s) => s.current)
  const remember = isAcousticRememberEnabled()
  const source = acousticProfileSource(current)
  return (
    <div className="divide-y divide-white/[0.06]">
      <Row label={t('acoustic.remember')} hint={t('acoustic.hint')}>
        <Switch
          checked={remember}
          onChange={setAcousticRememberEnabled}
          label={t('acoustic.remember')}
          className="focus-visible:ring-offset-transparent"
        />
      </Row>
      {source && (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5">
          <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-accent">
            {source === 'track' ? t('acoustic.forTrack') : t('acoustic.forArtist')}
          </span>
          <button
            type="button"
            onClick={() => resetAcousticProfileForTrack(current)}
            className="rounded-full border border-line px-3 py-1 text-xs text-dim transition-colors hover:border-accent/50 hover:text-fg"
          >
            {t('acoustic.reset')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Soft mono + L/C/R balance controls. */
export function AudioBalanceControls() {
  const t = useT()
  useServiceTick(subscribeAudioBalance)
  const { monoEnabled, balance } = getAudioBalance()
  const percent = Math.round(balance * 100)
  return (
    <div className="divide-y divide-white/[0.06]">
      <Row label={t('balance.mono')} hint={t('balance.monoHint')}>
        <Switch
          checked={monoEnabled}
          onChange={setMonoEnabled}
          label={t('balance.mono')}
          className="focus-visible:ring-offset-transparent"
        />
      </Row>
      <div className="px-4 py-3.5">
        <div className="flex items-center justify-between gap-2 text-xs text-dim">
          <span className="truncate">{t('balance.left')}</span>
          <span className="tnum shrink-0 font-mono text-[11px] text-fg">
            {percent === 0
              ? t('balance.center')
              : `${percent > 0 ? t('balance.rightShort') : t('balance.leftShort')} ${Math.abs(percent)}%`}
          </span>
          <span className="truncate text-right">{t('balance.right')}</span>
        </div>
        <input
          type="range"
          min={-100}
          max={100}
          step={5}
          value={percent}
          aria-label={t('balance.title')}
          onChange={(event) => setBalance(Number(event.target.value) / 100)}
          className="mt-2 w-full accent-[var(--color-accent)]"
        />
        <button
          type="button"
          onClick={resetBalance}
          disabled={balance === 0}
          className="mt-2 rounded-full border border-line px-3 py-1 text-xs text-dim transition-colors hover:border-accent/50 hover:text-fg disabled:opacity-40"
        >
          {t('balance.center')}
        </button>
      </div>
    </div>
  )
}

const AMBIENT_SCENES: { id: AmbienceScene; labelKey: 'ambient.rain' | 'ambient.city' | 'ambient.vinyl' }[] = [
  { id: 'rain', labelKey: 'ambient.rain' },
  { id: 'city', labelKey: 'ambient.city' },
  { id: 'vinyl', labelKey: 'ambient.vinyl' },
]

/** Procedural focus ambience: three scenes, master and follow-music gating. */
export function AmbientMixerControls() {
  const t = useT()
  useServiceTick(subscribeAmbientMixer)
  const state = getAmbientMixerState()
  return (
    <div className="divide-y divide-white/[0.06]">
      <Row label={t('ambient.title')} hint={t('ambient.hint')}>
        <Switch
          checked={state.enabled}
          onChange={setAmbientEnabled}
          label={t('ambient.title')}
          className="focus-visible:ring-offset-transparent"
        />
      </Row>
      {state.enabled && (
        <>
          {AMBIENT_SCENES.map((scene) => (
            <RangeRow
              key={scene.id}
              label={t(scene.labelKey)}
              value={state.scenes[scene.id]}
              min={0}
              max={100}
              suffix="%"
              onChange={(value) => setAmbientSceneVolume(scene.id, value)}
            />
          ))}
          <RangeRow
            label={t('ambient.master')}
            value={state.master * 100}
            min={0}
            max={100}
            suffix="%"
            onChange={(value) => setAmbientMaster(value / 100)}
          />
          <Row label={t('ambient.follow')} hint={t('ambient.followHint')}>
            <Switch
              checked={state.followMusic}
              onChange={setAmbientFollowMusic}
              label={t('ambient.follow')}
              className="focus-visible:ring-offset-transparent"
            />
          </Row>
        </>
      )}
    </div>
  )
}

/** Global trim/fade toggle. */
export function TrimSilenceToggle() {
  const t = useT()
  useServiceTick(subscribeTrimSilence)
  return (
    <Row label={t('trim.enable')} hint={t('trim.enableHint')}>
      <Switch
        checked={isTrimEnabled()}
        onChange={setTrimEnabled}
        label={t('trim.enable')}
        className="focus-visible:ring-offset-transparent"
      />
    </Row>
  )
}

function formatMb(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  if (mb < 10) return `${mb.toFixed(1)} MB`
  return `${Math.round(mb)} MB`
}

/** Offline cache: auto-cache toggle, live usage, a bounded ready list and clear button. */
export function OfflineCacheControls() {
  const t = useT()
  useServiceTick(subscribeOfflineCache)
  const stats = getOfflineStats()
  const auto = isOfflineAutoCacheEnabled()
  const [clearing, setClearing] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  // Only the most recent few rows are shown, so the card stays short at every screen width.
  const recent = listCachedTracks().slice(0, 5)
  return (
    <div className="divide-y divide-white/[0.06]">
      <Row label={t('offline.auto')} hint={t('offline.hint')}>
        <Switch
          checked={auto}
          onChange={setOfflineAutoCacheEnabled}
          label={t('offline.auto')}
          className="focus-visible:ring-offset-transparent"
        />
      </Row>
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0">
          <p className="truncate text-sm text-fg">{t('offline.title')}</p>
          <p className="tnum mt-0.5 truncate font-mono text-[11px] text-dim">
            {t('offline.usage', {
              used: formatMb(stats.bytes),
              max: formatMb(stats.maxBytes),
              n: stats.trackCount,
            })}
          </p>
        </div>
        <button
          type="button"
          disabled={clearing || stats.trackCount === 0}
          onClick={() => {
            setClearing(true)
            void clearOfflineCache().finally(() => setClearing(false))
          }}
          className="shrink-0 rounded-full border border-line px-3 py-1.5 text-xs text-dim transition-colors hover:border-red-400/50 hover:text-red-400 disabled:opacity-40"
        >
          {clearing ? t('offline.working') : t('offline.clear')}
        </button>
      </div>
      {recent.length > 0 && (
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-dim">{t('offline.readyTitle')}</p>
          <ul className="mt-2 space-y-1.5">
            {recent.map((entry) => {
              const label = entry.title || t('offline.unknownTrack')
              return (
                <li key={entry.trackId} className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-xs text-fg">
                    {label}
                    {entry.artist ? <span className="text-dim"> · {entry.artist}</span> : null}
                  </span>
                  <button
                    type="button"
                    disabled={removing === entry.trackId}
                    aria-label={`${t('offline.remove')}: ${label}`}
                    title={t('offline.remove')}
                    onClick={() => {
                      setRemoving(entry.trackId)
                      void removeCachedById(entry.trackId).finally(() => setRemoving(null))
                    }}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-white/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 disabled:opacity-40"
                  >
                    <CloseIcon size={12} />
                  </button>
                </li>
              )
            })}
          </ul>
          {stats.trackCount > recent.length && (
            <p className="tnum mt-1.5 text-[11px] text-dim">
              {t('offline.more', { n: stats.trackCount - recent.length })}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

const POLICIES: { value: AutoCachePolicy; labelKey: 'saver.policy.wifi' | 'saver.policy.always' | 'saver.policy.off' }[] = [
  { value: 'wifi_only', labelKey: 'saver.policy.wifi' },
  { value: 'always', labelKey: 'saver.policy.always' },
  { value: 'off', labelKey: 'saver.policy.off' },
]

/** Data saver: toggle, auto-cache policy, deferred clips and explanation. */
export function DataSaverControls() {
  const t = useT()
  useServiceTick(subscribeDataSaver)
  const settings = getDataSaverSettings()
  return (
    <div className="divide-y divide-white/[0.06]">
      <Row label={t('saver.enable')} hint={t('saver.hint')}>
        <Switch
          checked={settings.dataSaverEnabled}
          onChange={setDataSaverEnabled}
          label={t('saver.enable')}
          className="focus-visible:ring-offset-transparent"
        />
      </Row>
      <div className="px-4 py-3.5">
        <p className="text-sm font-medium text-fg">{t('saver.policy')}</p>
        <div role="radiogroup" aria-label={t('saver.policy')} className="mt-2 grid grid-cols-3 gap-2">
          {POLICIES.map((policy) => {
            const active = settings.autoCachePolicy === policy.value
            return (
              <button
                key={policy.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setAutoCachePolicy(policy.value)}
                className={`min-w-0 truncate rounded-xl border px-2 py-2 text-xs font-medium transition-colors ${
                  active ? 'border-accent/60 bg-accent/10 text-accent' : 'border-line text-dim hover:text-fg'
                }`}
              >
                {t(policy.labelKey)}
              </button>
            )
          })}
        </div>
      </div>
      <Row label={t('saver.deferClips')}>
        <Switch
          checked={settings.deferClipsUntilTap}
          onChange={setDeferClipsUntilTap}
          label={t('saver.deferClips')}
          className="focus-visible:ring-offset-transparent"
        />
      </Row>
    </div>
  )
}
