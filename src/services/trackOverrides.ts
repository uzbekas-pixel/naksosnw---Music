import type { Track } from '@/data/types'

/**
 * Title / artist / cover overrides for tracks that come from library.json.
 * Imported tracks keep their custom metadata on the record in IndexedDB instead.
 */
export interface TrackOverride {
  title?: string
  artist?: string
  /** Data URL of the custom cover, or `null` to explicitly fall back to the generative art. */
  cover?: string | null
}

const STORAGE_KEY = 'monolith:track-meta'

type Store = Record<string, TrackOverride>

function read(): Store {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Store) : {}
  } catch {
    return {}
  }
}

function write(store: Store): void {
  try {
    if (Object.keys(store).length === 0) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Quota exceeded / private mode: the edit still applies for this session.
  }
}

const cache: Store = read()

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

  if (next.title === undefined && next.artist === undefined && next.cover === undefined) delete cache[id]
  else cache[id] = next

  write(cache)
  notify()
}

/** Apply the saved override (if any) to a library.json track, before it enters the store. */
export function applyOverride(track: Track): Track {
  const override = cache[track.id]
  if (!override) return track
  const hasCover = 'cover' in override
  return {
    ...track,
    title: override.title ?? track.title,
    artist: override.artist ?? track.artist,
    artwork: hasCover ? (override.cover ?? undefined) : track.artwork,
  }
}

// Keep other tabs / the installed PWA in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return
    const fresh = read()
    for (const key of Object.keys(cache)) delete cache[key]
    Object.assign(cache, fresh)
    notify()
  })
}
