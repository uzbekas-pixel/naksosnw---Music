import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { createEmitter, parseJson, songKeyOf } from '@/services/trackKeys'
import type { Track } from '@/data/types'

/** A directed link: when `fromTrackId` finishes, `toTrackId` plays next (overrides shuffle). */
export interface TrackChain {
  fromTrackId: string
  toTrackId: string
  createdAt: number
  /** Canonical family keys kept as a fallback when an id changes. */
  fromSongKey?: string
  toSongKey?: string
}

const STORAGE_KEY = 'monolith:track-chains'
const MAX_LINKS = 300
const emitter = createEmitter()

let links: TrackChain[] | null = null

function load(): TrackChain[] {
  if (links) return links
  const raw = parseJson<unknown>(readScopedRaw(STORAGE_KEY), [])
  const out: TrackChain[] = []
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const row = item as Partial<TrackChain>
      if (typeof row.fromTrackId !== 'string' || typeof row.toTrackId !== 'string') continue
      if (!row.fromTrackId || !row.toTrackId || row.fromTrackId === row.toTrackId) continue
      out.push({
        fromTrackId: row.fromTrackId,
        toTrackId: row.toTrackId,
        createdAt: typeof row.createdAt === 'number' ? row.createdAt : 0,
        ...(typeof row.fromSongKey === 'string' ? { fromSongKey: row.fromSongKey } : {}),
        ...(typeof row.toSongKey === 'string' ? { toSongKey: row.toSongKey } : {}),
      })
    }
  }
  links = out
  return out
}

function persist(next: TrackChain[]): void {
  links = next.length > MAX_LINKS ? next.slice(next.length - MAX_LINKS) : next
  writeScopedRaw(STORAGE_KEY, JSON.stringify(links))
  emitter.emit()
}

function matchesFrom(link: TrackChain, track: Pick<Track, 'id' | 'artist' | 'title'>): boolean {
  if (link.fromTrackId === track.id) return true
  return Boolean(link.fromSongKey) && link.fromSongKey === songKeyOf(track)
}

/** The outgoing chain for a track, or null. */
export function chainFrom(track: Pick<Track, 'id' | 'artist' | 'title'>): TrackChain | null {
  return load().find((link) => matchesFrom(link, track)) ?? null
}

/** Target track id for a track's chain, or null. */
export function chainTargetFor(track: Pick<Track, 'id' | 'artist' | 'title'>): string | null {
  return chainFrom(track)?.toTrackId ?? null
}

/** All links whose source is one of the given ids (used for queue/row badges). */
export function chainTargetsMap(): Map<string, string> {
  const map = new Map<string, string>()
  for (const link of load()) map.set(link.fromTrackId, link.toTrackId)
  return map
}

export function subscribeTrackChains(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

/** True when adding from -> to would create a short loop back to `from`. */
export function wouldCreateChainLoop(fromId: string, toId: string): boolean {
  if (fromId === toId) return true
  let cursor: string | null = toId
  const seen = new Set<string>()
  while (cursor) {
    if (cursor === fromId) return true
    if (seen.has(cursor)) return false
    seen.add(cursor)
    cursor = load().find((link) => link.fromTrackId === cursor)?.toTrackId ?? null
  }
  return false
}

/** Create or replace the outgoing chain of `from`. Returns false for self-links or loops. */
export function setChain(from: Track, to: Track): boolean {
  if (from.id === to.id) return false
  if (wouldCreateChainLoop(from.id, to.id)) return false
  const next = load().filter((link) => !matchesFrom(link, from))
  next.push({
    fromTrackId: from.id,
    toTrackId: to.id,
    createdAt: Date.now(),
    fromSongKey: songKeyOf(from),
    toSongKey: songKeyOf(to),
  })
  persist(next)
  return true
}

/** Remove the outgoing chain of a track. */
export function removeChain(from: Pick<Track, 'id' | 'artist' | 'title'>): void {
  const current = load()
  const next = current.filter((link) => !matchesFrom(link, from))
  if (next.length === current.length) return
  persist(next)
}

onScopeChange(() => {
  links = null
  emitter.emit()
})
