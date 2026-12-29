import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { createEmitter, parseJson } from '@/services/trackKeys'

export type AutoCachePolicy = 'always' | 'wifi_only' | 'off'

export interface DataSaverSettings {
  dataSaverEnabled: boolean
  autoCachePolicy: AutoCachePolicy
  deferClipsUntilTap: boolean
}

const STORAGE_KEY = 'monolith:data-saver'

const DEFAULTS: DataSaverSettings = {
  dataSaverEnabled: false,
  autoCachePolicy: 'wifi_only',
  deferClipsUntilTap: true,
}

/** Minimal typing for the Network Information API, which is not in the standard DOM lib. */
interface NetworkInformationLike {
  saveData?: boolean
  effectiveType?: string
  type?: string
}

function connection(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null
  const nav = navigator as Navigator & { connection?: NetworkInformationLike }
  try {
    return nav.connection ?? null
  } catch {
    return null
  }
}

const emitter = createEmitter()
let state: DataSaverSettings | null = null

function load(): DataSaverSettings {
  if (state) return state
  const raw = parseJson<Partial<DataSaverSettings>>(readScopedRaw(STORAGE_KEY), {})
  state = {
    dataSaverEnabled: typeof raw.dataSaverEnabled === 'boolean' ? raw.dataSaverEnabled : DEFAULTS.dataSaverEnabled,
    autoCachePolicy:
      raw.autoCachePolicy === 'always' || raw.autoCachePolicy === 'wifi_only' || raw.autoCachePolicy === 'off'
        ? raw.autoCachePolicy
        : DEFAULTS.autoCachePolicy,
    deferClipsUntilTap: typeof raw.deferClipsUntilTap === 'boolean' ? raw.deferClipsUntilTap : DEFAULTS.deferClipsUntilTap,
  }
  return state
}

function update(patch: Partial<DataSaverSettings>): void {
  state = { ...load(), ...patch }
  writeScopedRaw(STORAGE_KEY, JSON.stringify(state))
  emitter.emit()
}

export function getDataSaverSettings(): DataSaverSettings {
  return load()
}

export function setDataSaverEnabled(dataSaverEnabled: boolean): void {
  update({ dataSaverEnabled })
}

export function setAutoCachePolicy(autoCachePolicy: AutoCachePolicy): void {
  update({ autoCachePolicy })
}

export function setDeferClipsUntilTap(deferClipsUntilTap: boolean): void {
  update({ deferClipsUntilTap })
}

export function subscribeDataSaver(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

/** True when the browser itself asks to save data, independent of our toggle. */
export function browserSaveData(): boolean {
  return connection()?.saveData === true
}

/** True when our data saver is ON or the browser reports Save-Data. */
export function isDataSaverActive(): boolean {
  return load().dataSaverEnabled || browserSaveData()
}

/** True when clips should wait for an explicit tap instead of fetching in the background. */
export function clipsDeferredUntilTap(): boolean {
  const settings = load()
  return isDataSaverActive() && settings.deferClipsUntilTap
}

/**
 * Whether automatic offline pre-caching is allowed right now.
 * `wifi_only` allows a Wi-Fi/ethernet connection or an unknown connection type (safe fallback);
 * any 2G/3G cellular connection pauses it.
 */
export function canAutoCache(): boolean {
  const settings = load()
  if (browserSaveData() && settings.autoCachePolicy !== 'always') return false
  if (settings.autoCachePolicy === 'off') return false
  if (settings.autoCachePolicy === 'always') return true
  const info = connection()
  if (!info) return true
  const type = (info.type ?? '').toLowerCase()
  if (type === 'wifi' || type === 'ethernet' || type === 'other' || type === 'unknown' || type === '') return true
  if (type === 'cellular' || type === 'bluetooth' || type === 'wimax') return false
  const effective = (info.effectiveType ?? '').toLowerCase()
  if (effective === 'slow-2g' || effective === '2g' || effective === '3g') return false
  return true
}

/** True for a slow/expensive connection (used to prefer light artwork). */
export function isSlowConnection(): boolean {
  const info = connection()
  if (!info) return false
  const effective = (info.effectiveType ?? '').toLowerCase()
  return effective === 'slow-2g' || effective === '2g' || effective === '3g'
}

onScopeChange(() => {
  state = null
  emitter.emit()
})
