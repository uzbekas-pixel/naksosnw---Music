import type { Track } from '@/data/types'
import { trackIdentityKey } from '@/services/trackMetadata'

/** Any record that can be found by its track id or its canonical artist + title family. */
export interface KeyedRecord {
  trackId: string
  songKey?: string
}

/** Canonical artist + title family key, reusing the strict helpers in trackMetadata. */
export function songKeyOf(track: Pick<Track, 'artist' | 'title'>): string {
  return trackIdentityKey(track.artist, track.title)
}

/** Find a record by track id first, then by canonical artist + title fallback. */
export function findKeyedRecord<T extends KeyedRecord>(
  map: Record<string, T>,
  track: Pick<Track, 'id' | 'artist' | 'title'>,
): T | undefined {
  if (map[track.id]) return map[track.id]
  const song = songKeyOf(track)
  for (const key in map) {
    const record = map[key]
    if (record && record.songKey === song) return record
  }
  return undefined
}

/** Tiny subscription helper shared by the localStorage-backed feature modules. */
export function createEmitter() {
  const listeners = new Set<() => void>()
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    emit(): void {
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch {
          /* a listener error must never break the feature */
        }
      }
    },
  }
}

/** Safe JSON parse of a scoped localStorage string; `fallback` on any corruption. */
export function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
