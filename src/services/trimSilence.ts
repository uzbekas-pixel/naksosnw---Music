import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { engine } from '@/audio/engine'
import { hasTrimGraph, readEnergy, resetTrimGain, setTrimGain } from '@/audio/graph'
import { findKeyedRecord, createEmitter, parseJson, songKeyOf, type KeyedRecord } from '@/services/trackKeys'
import { usePlayer } from '@/store/player'
import type { Track } from '@/data/types'

export interface TrimOverride extends KeyedRecord {
  trackId: string
  songKey?: string
  /** Start offset in seconds (intro trim). */
  startSec?: number
  /** End time in seconds (outro cut). */
  endSec?: number
  /** Skip leading silence when Web Audio energy detection is available. */
  skipSilence?: boolean
}

interface TrimState {
  enabled: boolean
  overrides: Record<string, TrimOverride>
}

export interface ResolvedTrim {
  startSec: number
  endSec: number | null
  skipSilence: boolean
  fade: boolean
  hasOverride: boolean
}

const STORAGE_KEY = 'monolith:trim-silence'
const MAX_OVERRIDES = 300
const emitter = createEmitter()
let state: TrimState | null = null
let initialised = false

function load(): TrimState {
  if (state) return state
  const raw = parseJson<Partial<TrimState>>(readScopedRaw(STORAGE_KEY), {})
  const overrides: Record<string, TrimOverride> = {}
  if (raw.overrides && typeof raw.overrides === 'object') {
    for (const [key, value] of Object.entries(raw.overrides)) {
      if (!value || typeof value !== 'object') continue
      const row = value as Partial<TrimOverride>
      if (typeof row.trackId !== 'string') continue
      overrides[key] = {
        trackId: row.trackId,
        ...(typeof row.songKey === 'string' ? { songKey: row.songKey } : {}),
        ...(typeof row.startSec === 'number' && Number.isFinite(row.startSec) && row.startSec > 0 ? { startSec: row.startSec } : {}),
        ...(typeof row.endSec === 'number' && Number.isFinite(row.endSec) && row.endSec > 0 ? { endSec: row.endSec } : {}),
        ...(row.skipSilence === true ? { skipSilence: true } : {}),
      }
    }
  }
  state = { enabled: raw.enabled === true, overrides }
  return state
}

function persist(next: TrimState): void {
  const keys = Object.keys(next.overrides)
  if (keys.length > MAX_OVERRIDES) {
    keys.slice(0, keys.length - MAX_OVERRIDES).forEach((key) => delete next.overrides[key])
  }
  state = next
  writeScopedRaw(STORAGE_KEY, JSON.stringify(next))
  emitter.emit()
}

export function isTrimEnabled(): boolean {
  return load().enabled
}

export function setTrimEnabled(enabled: boolean): void {
  const current = load()
  persist({ ...current, enabled })
}

export function subscribeTrimSilence(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

export function getTrimOverride(track: Pick<Track, 'id' | 'artist' | 'title'>): TrimOverride | null {
  return findKeyedRecord(load().overrides, track) ?? null
}

export function hasTrimOverride(track: Pick<Track, 'id' | 'artist' | 'title'>): boolean {
  const override = getTrimOverride(track)
  return Boolean(override && (override.startSec || override.endSec || override.skipSilence))
}

/** True when the global toggle or a per-track override is active. */
export function isTrackTrimmed(track: Pick<Track, 'id' | 'artist' | 'title'>): boolean {
  return load().enabled || hasTrimOverride(track)
}

export function setTrimOverride(
  track: Pick<Track, 'id' | 'artist' | 'title'>,
  patch: Partial<Pick<TrimOverride, 'startSec' | 'endSec' | 'skipSilence'>>,
): void {
  const current = load()
  const existing = getTrimOverride(track)
  if (existing && existing.trackId !== track.id) delete current.overrides[existing.trackId]
  const base = existing ? { ...existing } : { trackId: track.id, songKey: songKeyOf(track) }
  if ('startSec' in patch) {
    if (typeof patch.startSec === 'number' && patch.startSec > 0) base.startSec = Math.round(patch.startSec * 10) / 10
    else delete base.startSec
  }
  if ('endSec' in patch) {
    if (typeof patch.endSec === 'number' && patch.endSec > 0) base.endSec = Math.round(patch.endSec * 10) / 10
    else delete base.endSec
  }
  if ('skipSilence' in patch) {
    if (patch.skipSilence) base.skipSilence = true
    else delete base.skipSilence
  }
  const next = { ...current, overrides: { ...current.overrides, [track.id]: base } }
  persist(next)
}

export function clearTrimOverride(track: Pick<Track, 'id' | 'artist' | 'title'>): void {
  const current = load()
  const existing = getTrimOverride(track)
  if (!existing) return
  const overrides = { ...current.overrides }
  delete overrides[existing.trackId]
  persist({ ...current, overrides })
}

export function resolveTrim(track: Track, duration = 0): ResolvedTrim {
  const current = load()
  const override = findKeyedRecord(current.overrides, track)
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : track.duration ?? 0
  // Intro start is clamped safely: from 0 up to (duration - 2).
  const maxStart = safeDuration > 0 ? Math.max(0, safeDuration - 2) : 0
  const startSec = override?.startSec ? Math.min(override.startSec, maxStart) : 0
  let endSec = override?.endSec && override.endSec > 0 ? override.endSec : null
  if (endSec !== null && safeDuration > 0) endSec = Math.min(endSec, safeDuration)
  if (endSec !== null && endSec <= startSec + 1) endSec = safeDuration > startSec + 1 ? safeDuration : null
  const hasOverride = Boolean(override && (override.startSec || override.endSec || override.skipSilence))
  return {
    startSec,
    endSec,
    skipSilence: current.enabled && Boolean(override?.skipSilence),
    fade: current.enabled || hasOverride,
    hasOverride,
  }
}

function clampFade(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * Wire intro trim, outro fade and optional silence skipping to the single audio engine. Safe on
 * YouTube iframe playback (the Web Audio detection simply returns null and the timing logic is
 * skipped when the element is not the active source).
 */
export function initTrimSilence(): void {
  if (initialised) return
  initialised = true
  load()

  let baseElVolume: number | null = null
  let advancing = false
  let fading = false
  let silentSince = 0
  let skipDoneFor: string | null = null

  const restoreGain = () => {
    resetTrimGain()
    if (baseElVolume !== null) {
      engine.el.volume = baseElVolume
      baseElVolume = null
    }
    fading = false
  }

  const resetPlaybackState = () => {
    restoreGain()
    advancing = false
    silentSince = 0
  }

  usePlayer.subscribe((next, prev) => {
    if (next.current !== prev.current) {
      resetPlaybackState()
      skipDoneFor = null
    }
  })

  engine.on('loadedmetadata', () => {
    const track = usePlayer.getState().current
    if (!track) return
    const trim = resolveTrim(track, engine.duration)
    // Apply the intro start only on a fresh load (past pending resume the element already sits
    // where the queue left it). Never call play() here: the player store owns playback.
    if (trim.startSec > 0 && engine.currentTime < trim.startSec - 0.05) {
      try {
        engine.seek(trim.startSec)
      } catch {
        /* metadata may still settle; the track simply starts from the top */
      }
    }
  })

  const release = () => resetPlaybackState()
  engine.on('pause', () => {
    if (engine.isSwitching) return
    release()
  })
  engine.on('seeked', () => {
    if (advancing) return
    restoreGain()
    silentSince = 0
  })

  engine.on('timeupdate', () => {
    const track = usePlayer.getState().current
    if (!track || advancing) return
    const time = engine.currentTime
    const duration = engine.duration
    const trim = resolveTrim(track, duration)
    const effectiveEnd = trim.endSec ?? (duration > 0 ? duration : 0)

    // Custom end point: advance exactly like a natural finish, with no double play() call.
    if (trim.endSec && time >= trim.endSec - 0.03) {
      advancing = true
      restoreGain()
      usePlayer.getState().handleEnded()
      return
    }

    // Optional lead-in silence skip when Web Audio energy data is available.
    if (trim.skipSilence && skipDoneFor !== track.id && time < 20 && !trim.startSec) {
      const energy = readEnergy()
      if (energy !== null) {
        if (energy < 0.012) {
          if (!silentSince) silentSince = Date.now()
          if (Date.now() - silentSince > 900) {
            skipDoneFor = track.id
            silentSince = 0
            try {
              engine.seek(Math.min(time + 0.6, effectiveEnd > 1 ? effectiveEnd - 1 : time + 0.6))
            } catch {
              /* ignore */
            }
            return
          }
        } else {
          silentSince = 0
        }
      }
    }

    // Outro soft fade over the final 1.5–4 s before the track end or custom end point.
    if (trim.fade && effectiveEnd > 0) {
      const remaining = effectiveEnd - time
      const fadeLength = Math.min(4, Math.max(1.5, effectiveEnd * 0.06))
      if (remaining > 0 && remaining <= fadeLength) {
        const gain = clampFade(remaining / fadeLength)
        if (hasTrimGraph()) {
          setTrimGain(gain, 0.12)
        } else {
          if (baseElVolume === null) baseElVolume = engine.el.volume
          engine.el.volume = Math.max(0, baseElVolume * gain)
        }
        fading = true
      } else if (fading) {
        // Seeked back before the fade zone: restore the user volume.
        restoreGain()
      }
    } else if (fading) {
      restoreGain()
    }
  })

  engine.on('ended', () => {
    restoreGain()
    advancing = false
  })
}

onScopeChange(() => {
  state = null
  emitter.emit()
})
