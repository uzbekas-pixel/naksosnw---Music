import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { EQ_FREQUENCIES } from '@/audio/graph'
import { normalizeArtist } from '@/services/trackMetadata'
import { createEmitter, findKeyedRecord, parseJson, songKeyOf, type KeyedRecord } from '@/services/trackKeys'
import { usePlayer } from '@/store/player'
import { EQ_PRESETS, useSettings, type EqPreset } from '@/store/settings'
import type { Track } from '@/data/types'

export interface EqProfile {
  preset: EqPreset
  gains: number[]
  updatedAt: number
}

interface TrackEqProfile extends EqProfile, KeyedRecord {
  trackId: string
  songKey: string
}

interface AcousticState {
  remember: boolean
  tracks: Record<string, TrackEqProfile>
  artists: Record<string, EqProfile>
  /** Global fallback curve, used by the one-tap reset. */
  global: EqProfile
}

const STORAGE_KEY = 'monolith:acoustic-profiles'
const MAX_TRACK_PROFILES = 200
const MAX_ARTIST_PROFILES = 80
const DEFAULT_EQ: EqProfile = { preset: 'flat', gains: [...EQ_PRESETS.flat], updatedAt: 0 }
const emitter = createEmitter()

let state: AcousticState | null = null
let applying = false
let initialised = false

function validProfile(value: unknown): EqProfile | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<EqProfile>
  const preset = typeof raw.preset === 'string' ? (raw.preset as EqPreset) : 'custom'
  const gains = Array.isArray(raw.gains)
    ? EQ_FREQUENCIES.map((_, i) => (typeof raw.gains?.[i] === 'number' && Number.isFinite(raw.gains[i]) ? raw.gains[i] : 0))
    : [...EQ_PRESETS.flat]
  return { preset, gains, updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0 }
}

function load(): AcousticState {
  if (state) return state
  const raw = parseJson<Partial<AcousticState>>(readScopedRaw(STORAGE_KEY), {})
  const tracks: Record<string, TrackEqProfile> = {}
  if (raw.tracks && typeof raw.tracks === 'object') {
    for (const [key, value] of Object.entries(raw.tracks)) {
      const profile = validProfile(value)
      const entry = value as Partial<TrackEqProfile>
      if (profile && typeof entry.trackId === 'string') {
        tracks[key] = { ...profile, trackId: entry.trackId, songKey: typeof entry.songKey === 'string' ? entry.songKey : '' }
      }
    }
  }
  const artists: Record<string, EqProfile> = {}
  if (raw.artists && typeof raw.artists === 'object') {
    for (const [key, value] of Object.entries(raw.artists)) {
      const profile = validProfile(value)
      if (profile) artists[key] = profile
    }
  }
  state = {
    remember: raw.remember === true,
    tracks,
    artists,
    global: validProfile(raw.global) ?? { ...DEFAULT_EQ, gains: [...DEFAULT_EQ.gains] },
  }
  return state
}

function persist(next: AcousticState): void {
  // LRU cap: keep the newest profiles, drop the oldest first.
  const prune = <T extends EqProfile>(map: Record<string, T>, cap: number) => {
    const keys = Object.keys(map)
    if (keys.length > cap) {
      keys
        .sort((a, b) => map[a].updatedAt - map[b].updatedAt)
        .slice(0, keys.length - cap)
        .forEach((key) => delete map[key])
    }
  }
  prune(next.tracks, MAX_TRACK_PROFILES)
  prune(next.artists, MAX_ARTIST_PROFILES)
  state = next
  writeScopedRaw(STORAGE_KEY, JSON.stringify(next))
  emitter.emit()
}

/** The track / artist profile that currently applies to a track, if any. */
export function acousticProfileSource(track: Track | null): 'track' | 'artist' | null {
  if (!track) return null
  const current = load()
  if (findKeyedRecord(current.tracks, track)) return 'track'
  const artist = normalizeArtist(track.artist)
  if (artist && current.artists[artist]) return 'artist'
  return null
}

export function isAcousticRememberEnabled(): boolean {
  return load().remember
}

export function setAcousticRememberEnabled(remember: boolean): void {
  const current = load()
  persist({ ...current, remember })
  // Turning the memory on captures the current curve for the active track right away.
  if (remember) captureCurrentProfile()
}

export function subscribeAcousticProfiles(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

function applyProfile(profile: EqProfile): void {
  applying = true
  try {
    useSettings.getState().setEqCurve(profile.preset, profile.gains)
  } finally {
    applying = false
  }
  emitter.emit()
}

/** Resolution order on track change: trackId profile -> artist profile -> global default EQ. */
function resolveFor(track: Track): void {
  const current = load()
  const trackProfile = findKeyedRecord(current.tracks, track)
  if (trackProfile) {
    applyProfile(trackProfile)
    return
  }
  const artist = normalizeArtist(track.artist)
  const artistProfile = artist ? current.artists[artist] : undefined
  if (artistProfile) {
    applyProfile(artistProfile)
    return
  }
  // No saved profile: use the global default when profiles are remembered, otherwise leave the
  // user's manual EQ alone.
  if (current.remember) applyProfile(current.global)
}

function captureCurrentProfile(): void {
  const current = load()
  if (!current.remember) return
  const track = usePlayer.getState().current
  if (!track) return
  const settings = useSettings.getState()
  const profile: EqProfile = {
    preset: settings.eqPreset,
    gains: settings.eqGains.slice(),
    updatedAt: Date.now(),
  }
  const songKey = songKeyOf(track)
  const tracks = {
    ...current.tracks,
    [track.id]: { ...profile, trackId: track.id, songKey },
  }
  // Drop a stale alias stored under another id for the same song family.
  for (const key of Object.keys(tracks)) {
    if (key !== track.id && tracks[key].songKey === songKey) delete tracks[key]
  }
  const artist = normalizeArtist(track.artist)
  const artists = artist ? { ...current.artists, [artist]: profile } : current.artists
  persist({ ...current, tracks, artists })
}

/** One-tap reset: forget the track and artist curves and go back to the global default EQ. */
export function resetAcousticProfileForTrack(track: Track | null): void {
  if (!track) return
  const current = load()
  const tracks = { ...current.tracks }
  const existing = findKeyedRecord(tracks, track)
  if (existing) delete tracks[existing.trackId]
  const artist = normalizeArtist(track.artist)
  const artists = { ...current.artists }
  if (artist) delete artists[artist]
  persist({ ...current, tracks, artists })
  applyProfile(current.global)
}

/** Wire the profile recall on track change and the save on user EQ edits. Call once at startup. */
export function initAcousticProfiles(): void {
  if (initialised) return
  initialised = true
  load()
  usePlayer.subscribe((next, prev) => {
    if (next.current === prev.current) return
    if (next.current) resolveFor(next.current)
    else if (load().remember) applyProfile(load().global)
    emitter.emit()
  })
  const initial = usePlayer.getState().current
  if (initial) resolveFor(initial)
  useSettings.subscribe((next, prev) => {
    if (applying) return
    if (next.eqGains === prev.eqGains && next.eqPreset === prev.eqPreset) return
    const current = load()
    if (!current.remember) {
      // Remembering is off: the manual curve is the global default.
      persist({
        ...current,
        global: { preset: next.eqPreset, gains: next.eqGains.slice(), updatedAt: Date.now() },
      })
      return
    }
    captureCurrentProfile()
  })
}

onScopeChange(() => {
  state = null
  emitter.emit()
})
