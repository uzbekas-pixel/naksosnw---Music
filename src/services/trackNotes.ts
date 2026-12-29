import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import type { Track } from '@/data/types'
import { createEmitter, findKeyedRecord, parseJson, songKeyOf } from '@/services/trackKeys'

/** A personal note ("capsule") attached to a track. */
export interface TrackNote {
  trackId: string
  songKey: string
  text: string
  updatedAt: number
  tag?: string
}

export const NOTE_MAX_LENGTH = 180
const STORAGE_KEY = 'monolith:track-notes'
const MAX_NOTES = 500
const emitter = createEmitter()

let cache: Record<string, TrackNote> | null = null

function load(): Record<string, TrackNote> {
  if (cache) return cache
  const parsed = parseJson<Record<string, TrackNote>>(readScopedRaw(STORAGE_KEY), {})
  const out: Record<string, TrackNote> = {}
  if (parsed && typeof parsed === 'object') {
    for (const [key, value] of Object.entries(parsed)) {
      if (value && typeof value.text === 'string' && typeof value.trackId === 'string') out[key] = value
    }
  }
  cache = out
  return out
}

function persist(next: Record<string, TrackNote>): void {
  // Keep the map bounded: drop the oldest edited notes first.
  const keys = Object.keys(next)
  if (keys.length > MAX_NOTES) {
    keys
      .sort((a, b) => next[a].updatedAt - next[b].updatedAt)
      .slice(0, keys.length - MAX_NOTES)
      .forEach((key) => delete next[key])
  }
  cache = next
  writeScopedRaw(STORAGE_KEY, JSON.stringify(next))
  emitter.emit()
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX_LENGTH)
}

/** The saved note for a track, matched by id first and then by canonical artist + title. */
export function getTrackNote(track: Pick<Track, 'id' | 'artist' | 'title'>): TrackNote | null {
  return findKeyedRecord(load(), track) ?? null
}

/** Save (or update) a note. Empty text deletes the note. Returns the stored note or null. */
export function saveTrackNote(
  track: Pick<Track, 'id' | 'artist' | 'title'>,
  text: string,
  tag?: string,
): TrackNote | null {
  const trimmed = cleanText(text)
  const notes = { ...load() }
  const existing = findKeyedRecord(notes, track)
  // Drop any stale alias so the note is stored once under its canonical id.
  if (existing && existing.trackId !== track.id) delete notes[existing.trackId]
  if (!trimmed) {
    delete notes[track.id]
    persist(notes)
    return null
  }
  const note: TrackNote = {
    trackId: track.id,
    songKey: songKeyOf(track),
    text: trimmed,
    updatedAt: Date.now(),
    ...(tag ? { tag: tag.slice(0, 40) } : {}),
  }
  notes[track.id] = note
  persist(notes)
  return note
}

export function deleteTrackNote(track: Pick<Track, 'id' | 'artist' | 'title'>): void {
  const notes = { ...load() }
  const existing = findKeyedRecord(notes, track)
  if (!existing) return
  delete notes[existing.trackId]
  persist(notes)
}

/** All saved notes, newest first. */
export function listTrackNotes(): TrackNote[] {
  return Object.values(load()).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** Subscribe to note changes (for React `useSyncExternalStore` or a small hook). */
export function subscribeTrackNotes(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

export function trackNoteCount(): number {
  return Object.keys(load()).length
}

onScopeChange(() => {
  cache = null
  emitter.emit()
})
