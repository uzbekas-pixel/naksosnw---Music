import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { engine } from '@/audio/engine'
import { youtubeAudio } from '@/audio/youtube'
import { createEmitter, parseJson, songKeyOf } from '@/services/trackKeys'
import { useLikes } from '@/store/likes'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import type { Track } from '@/data/types'

/**
 * Quiet discovery journal: records a track on its FIRST meaningful engagement (played past ~30 s,
 * or liked/saved), grouped by month separately from raw play history.
 */
export interface DiscoveryEntry {
  trackId: string
  songKey: string
  artist: string
  title: string
  cover?: string
  firstLikedOrHeardAt: number
  /** Minimal snapshot so the entry can still be played after a library change. */
  track: Track
}

const STORAGE_KEY = 'monolith:discovery-journal'
const MAX_ENTRIES = 600
const ENGAGE_SECONDS = 30
const emitter = createEmitter()

let entries: DiscoveryEntry[] | null = null
let initialised = false

function load(): DiscoveryEntry[] {
  if (entries) return entries
  const raw = parseJson<unknown>(readScopedRaw(STORAGE_KEY), [])
  const out: DiscoveryEntry[] = []
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const row = item as Partial<DiscoveryEntry>
      if (typeof row.trackId !== 'string' || typeof row.title !== 'string' || typeof row.artist !== 'string') continue
      const track: Track =
        row.track && typeof row.track === 'object' && typeof row.track.src === 'string'
          ? row.track
          : { id: row.trackId, title: row.title, artist: row.artist, src: '' }
      out.push({
        trackId: row.trackId,
        songKey: typeof row.songKey === 'string' ? row.songKey : songKeyOf(track),
        artist: row.artist,
        title: row.title,
        ...(typeof row.cover === 'string' ? { cover: row.cover } : {}),
        firstLikedOrHeardAt: typeof row.firstLikedOrHeardAt === 'number' ? row.firstLikedOrHeardAt : Date.now(),
        track,
      })
    }
  }
  entries = out
  return out
}

function persist(next: DiscoveryEntry[]): void {
  entries = next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next
  writeScopedRaw(STORAGE_KEY, JSON.stringify(entries))
  emitter.emit()
}

export function getDiscoveryEntries(): DiscoveryEntry[] {
  return load()
}

export function subscribeDiscoveryJournal(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

function hasDiscovery(track: Pick<Track, 'id' | 'artist' | 'title'>): boolean {
  const song = songKeyOf(track)
  return load().some((entry) => entry.trackId === track.id || (entry.songKey && entry.songKey === song))
}

/** Record a first-time discovery. Later plays or likes never add duplicates. */
export function recordDiscovery(track: Track, at = Date.now()): boolean {
  if (!track || !track.id) return false
  if (hasDiscovery(track)) return false
  const snapshot: Track = {
    id: track.id,
    title: track.title,
    artist: track.artist,
    src: track.src,
    ...(track.albumId ? { albumId: track.albumId } : {}),
    ...(track.duration ? { duration: track.duration } : {}),
    ...(track.artwork ? { artwork: track.artwork } : {}),
    ...(track.online ? { online: true } : {}),
    ...(track.local ? { local: true } : {}),
    ...(track.isShortPreview ? { isShortPreview: true } : {}),
  }
  const entry: DiscoveryEntry = {
    trackId: track.id,
    songKey: songKeyOf(track),
    artist: track.artist,
    title: track.title,
    ...(snapshot.artwork ? { cover: snapshot.artwork } : {}),
    firstLikedOrHeardAt: at,
    track: snapshot,
  }
  persist([...load(), entry])
  return true
}

/** Wire the engagement tracking to the single audio sources and the likes store. */
export function initDiscoveryJournal(): void {
  if (initialised) return
  initialised = true
  load()

  const checkPlayed = (time: number) => {
    const player = usePlayer.getState()
    const track = player.current
    if (!track || player.status !== 'playing') return
    const duration = track.duration && track.duration > 0 ? track.duration : 0
    // “Meaningful engagement”: past 30 s, or past 60% of a shorter track.
    const threshold = duration > 0 && duration < 45 ? duration * 0.6 : ENGAGE_SECONDS
    if (time >= threshold) recordDiscovery(track)
  }

  engine.on('timeupdate', () => checkPlayed(engine.currentTime))
  youtubeAudio.on('timeupdate', () => checkPlayed(youtubeAudio.currentTime))

  // Liking/saving a track also counts as first engagement, even without 30 s of listening.
  useLikes.subscribe((next, prev) => {
    const library = useLibrary.getState().tracksById
    const current = usePlayer.getState().current
    for (const id of Object.keys(next.likedAt)) {
      if (id in prev.likedAt) continue
      const track = library[id] ?? (current?.id === id ? current : undefined)
      if (track) recordDiscovery(track)
    }
  })
}

onScopeChange(() => {
  entries = null
  emitter.emit()
})
