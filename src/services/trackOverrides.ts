import type { Track } from '@/data/types'

/**
 * Title / artist / cover overrides for library.json catalogue tracks: the shared layer
 * published from the Admin Panel, with this device's own edits on top.
 * Imported tracks keep their custom metadata on the record in IndexedDB instead.
 */
export interface TrackOverride {
  title?: string
  artist?: string
  /** Data URL of the custom cover, or `null` to explicitly fall back to the built-in cover. */
  cover?: string | null
  /** Last edit time, used for "recently modified" ordering in the Admin Panel. */
  updatedAt?: number
}

const STORAGE_KEY = 'monolith:track-meta'
/** Cached copy of the shared overrides published by the admin account (see `globalOverrides.ts`). */
const GLOBAL_KEY = 'monolith:track-meta-global'

type Store = Record<string, TrackOverride>

function read(key: string): Store {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Store) : {}
  } catch {
    return {}
  }
}

function write(key: string, store: Store): void {
  try {
    if (Object.keys(store).length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(store))
  } catch {
    // Quota exceeded / private mode: the edit still applies for this session.
  }
}

const cache: Store = read(STORAGE_KEY)
const globalCache: Store = read(GLOBAL_KEY)

function replace(target: Store, fresh: Store): void {
  for (const key of Object.keys(target)) delete target[key]
  Object.assign(target, fresh)
}

type Listener = () => void
const listeners = new Set<Listener>()

function notify(): void {
  for (const fn of listeners) fn()
}

/** Called after overrides change in this tab or another one. */
export function onOverridesChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Merge edits into the stored override. `null` removes a field; an absent key leaves it untouched. */
export function setOverride(
  id: string,
  patch: { title?: string | null; artist?: string | null; cover?: string | null },
): void {
  const next: TrackOverride = { ...cache[id] }
  if (patch.title !== undefined) {
    if (patch.title) next.title = patch.title
    else delete next.title
  }
  if (patch.artist !== undefined) {
    if (patch.artist) next.artist = patch.artist
    else delete next.artist
  }
  if (patch.cover !== undefined) next.cover = patch.cover
  next.updatedAt = Date.now()

  if (next.title === undefined && next.artist === undefined && next.cover === undefined) delete cache[id]
  else cache[id] = next

  write(STORAGE_KEY, cache)
  notify()
}

/** Replace (or clear with `null`) this device's whole override of a track. */
export function replaceOverride(id: string, override: TrackOverride | null): void {
  if (override && (override.title || override.artist || 'cover' in override)) {
    cache[id] = { ...override, updatedAt: override.updatedAt ?? Date.now() }
  } else delete cache[id]
  write(STORAGE_KEY, cache)
  notify()
}

/** This device's override and the shared one for a track, e.g. to prefill an edit form. */
export function readOverrides(id: string): { local?: TrackOverride; global?: TrackOverride } {
  return { local: cache[id], global: globalCache[id] }
}

/** Replace every shared override (fresh copy from the database). */
export function setGlobalTrackOverrides(store: Store): void {
  replace(globalCache, store)
  write(GLOBAL_KEY, globalCache)
  notify()
}

/** Set or clear (`null`) the shared override of one track after the admin published it. */
export function setGlobalTrackOverride(id: string, override: TrackOverride | null): void {
  if (override && (override.title || override.artist || override.cover)) {
    globalCache[id] = { ...override, updatedAt: override.updatedAt ?? Date.now() }
  } else delete globalCache[id]
  write(GLOBAL_KEY, globalCache)
  notify()
}

function applyLayer(track: Track, override: TrackOverride | undefined): Track {
  if (!override) return track
  const hasCover = 'cover' in override
  return {
    ...track,
    title: override.title ?? track.title,
    artist: override.artist ?? track.artist,
    artwork: hasCover ? (override.cover ?? undefined) : track.artwork,
  }
}

/** Apply the shared override, then this device's own edit, to a catalogue track. */
export function applyOverride(track: Track): Track {
  return applyLayer(applyLayer(track, globalCache[track.id]), cache[track.id])
}

// Keep other tabs / the installed PWA in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) replace(cache, read(STORAGE_KEY))
    else if (e.key === GLOBAL_KEY) replace(globalCache, read(GLOBAL_KEY))
    else return
    notify()
  })
}
