import { currentScope, onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { canAutoCache } from '@/services/dataSaver'
import { isVideoGone, markVideoGone, videoIdFromStreamUrl } from '@/services/discovery'
import { createEmitter, parseJson, songKeyOf } from '@/services/trackKeys'
import { useLikes } from '@/store/likes'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useStats } from '@/store/stats'
import type { Track } from '@/data/types'

/**
 * Offline audio cache: direct audio streams are stored as Blobs in IndexedDB, with a compact
 * metadata index in localStorage. YouTube iframe-only streams and non-audio responses are skipped
 * gracefully. A size cap (default 250 MB) evicts the least recently used entries first.
 */
export interface OfflineMeta {
  trackId: string
  songKey: string
  url: string
  sizeBytes: number
  cachedAt: number
  lastPlayedAt: number
  /** Display title / artist for the bounded cache list; absent on older entries. */
  title?: string
  artist?: string
}

export interface OfflineStats {
  trackCount: number
  bytes: number
  maxBytes: number
  autoCacheEnabled: boolean
}

interface OfflineSettings {
  autoCacheEnabled: boolean
}

interface BlobRecord {
  trackId: string
  blob: Blob
}

const DB_NAME = 'monolith-offline-cache'
const DB_VERSION = 1
const STORE = 'blobs'
const META_KEY = 'monolith:offline-cache-meta'
const SETTINGS_KEY = 'monolith:offline-cache-settings'
export const OFFLINE_MAX_BYTES = 250 * 1024 * 1024
const MAX_META_ENTRIES = 400
/** Session window: a track whose stream answered 410 is not cached or retried again. */
const UNAVAILABLE_TTL_MS = 30 * 60 * 1000
const unavailableUntil = new Map<string, number>()

const emitter = createEmitter()
let metaCache: OfflineMeta[] | null = null
let settingsCache: OfflineSettings | null = null
let dbPromise: Promise<IDBDatabase> | null = null
let dbScope = ''
let activeBlob: { trackId: string; url: string } | null = null
const inflight = new Set<string>()
let initialised = false
let autoRunning = false
let autoTimer = 0
let autoRetryTimer = 0

function emit(): void {
  emitter.emit()
}

function dbName(): string {
  return currentScope() === 'guest' ? DB_NAME : `${DB_NAME}:${currentScope()}`
}

function closeDb(): void {
  const pending = dbPromise
  dbPromise = null
  dbScope = ''
  if (pending) void pending.then((db) => db.close()).catch(() => undefined)
}

function openDb(): Promise<IDBDatabase> {
  const name = dbName()
  if (dbPromise && dbScope !== name) closeDb()
  if (dbPromise) return dbPromise
  dbScope = name
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = indexedDB.open(name, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'trackId' })
    }
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      dbPromise = null
      reject(req.error ?? new Error('Could not open offline cache'))
    }
    req.onblocked = () => {
      dbPromise = null
      reject(new Error('Offline cache is blocked'))
    }
  })
  return dbPromise
}

function idbRequest<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        const req = run(tx.objectStore(STORE))
        tx.oncomplete = () => resolve(req.result)
        tx.onerror = () => reject(tx.error ?? req.error ?? new Error('IndexedDB error'))
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
      }),
  )
}

function loadMeta(): OfflineMeta[] {
  if (metaCache) return metaCache
  const raw = parseJson<unknown>(readScopedRaw(META_KEY), [])
  const out: OfflineMeta[] = []
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const row = item as Partial<OfflineMeta>
      if (typeof row.trackId !== 'string' || typeof row.url !== 'string') continue
      out.push({
        trackId: row.trackId,
        songKey: typeof row.songKey === 'string' ? row.songKey : '',
        url: row.url,
        sizeBytes: typeof row.sizeBytes === 'number' && Number.isFinite(row.sizeBytes) ? row.sizeBytes : 0,
        cachedAt: typeof row.cachedAt === 'number' ? row.cachedAt : 0,
        lastPlayedAt: typeof row.lastPlayedAt === 'number' ? row.lastPlayedAt : 0,
        ...(typeof row.title === 'string' && row.title ? { title: row.title.slice(0, 400) } : {}),
        ...(typeof row.artist === 'string' && row.artist ? { artist: row.artist.slice(0, 400) } : {}),
      })
    }
  }
  metaCache = out
  return out
}

function saveMeta(metas: OfflineMeta[]): void {
  metaCache = metas.length > MAX_META_ENTRIES ? metas.slice(metas.length - MAX_META_ENTRIES) : metas
  writeScopedRaw(META_KEY, JSON.stringify(metaCache))
  emit()
}

function loadSettings(): OfflineSettings {
  if (settingsCache) return settingsCache
  const raw = parseJson<Partial<OfflineSettings>>(readScopedRaw(SETTINGS_KEY), {})
  settingsCache = { autoCacheEnabled: raw.autoCacheEnabled !== false }
  return settingsCache
}

export function isOfflineAutoCacheEnabled(): boolean {
  return loadSettings().autoCacheEnabled
}

export function setOfflineAutoCacheEnabled(autoCacheEnabled: boolean): void {
  settingsCache = { autoCacheEnabled }
  writeScopedRaw(SETTINGS_KEY, JSON.stringify(settingsCache))
  emit()
  if (autoCacheEnabled) scheduleAutoCache(1500)
}

export function subscribeOfflineCache(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

export function getOfflineMetaCount(): number {
  return loadMeta().length
}

export function getOfflineStats(): OfflineStats {
  const metas = loadMeta()
  return {
    trackCount: metas.length,
    bytes: metas.reduce((sum, entry) => sum + entry.sizeBytes, 0),
    maxBytes: OFFLINE_MAX_BYTES,
    autoCacheEnabled: isOfflineAutoCacheEnabled(),
  }
}

export function findOfflineMeta(track: Pick<Track, 'id' | 'artist' | 'title'>): OfflineMeta | null {
  const metas = loadMeta()
  const direct = metas.find((entry) => entry.trackId === track.id)
  if (direct) return direct
  const song = songKeyOf(track)
  return metas.find((entry) => entry.songKey === song) ?? null
}

export function isTrackCached(track: Pick<Track, 'id' | 'artist' | 'title'>): boolean {
  return findOfflineMeta(track) !== null
}

function unavailableKeys(track: Pick<Track, 'id' | 'artist' | 'title'>): string[] {
  return [track.id, songKeyOf(track)]
}

/** True when this track answered a final 410/404 at the stream endpoint in this session. */
export function isTrackUnavailable(track: Pick<Track, 'id' | 'artist' | 'title' | 'src'>): boolean {
  const now = Date.now()
  for (const key of unavailableKeys(track)) {
    const until = unavailableUntil.get(key)
    if (until === undefined) continue
    if (until > now) return true
    unavailableUntil.delete(key)
  }
  const videoId = videoIdFromStreamUrl(track.src)
  return Boolean(videoId && isVideoGone(videoId))
}

function markTrackUnavailable(track: Pick<Track, 'id' | 'artist' | 'title' | 'src'>): void {
  const until = Date.now() + UNAVAILABLE_TTL_MS
  for (const key of unavailableKeys(track)) unavailableUntil.set(key, until)
  const videoId = videoIdFromStreamUrl(track.src)
  if (videoId) markVideoGone(videoId)
}

/** Only direct audio URLs can be cached; local files, blob/data URLs and iframe-only sources skip. */
export function isCacheableTrack(track: Track): boolean {
  if (track.local) return false
  // Deezer / iTunes preview rows carry a 30-second preview URL in `src`: never cache that clip as
  // if it were the full song. Only rows explicitly marked as short previews ("30s Hits") may cache.
  if (/^(?:dz|it)-/.test(track.id) && track.isShortPreview !== true) return false
  const src = track.src?.trim() ?? ''
  if (!src) return false
  if (/^(?:blob:|data:|javascript:)/i.test(src)) return false
  return /^https?:\/\//i.test(src) || src.startsWith('/')
}

function validAudioType(value: string): boolean {
  if (!value) return true
  const type = value.toLowerCase().split(';')[0].trim()
  if (type.startsWith('audio/')) return true
  if (type === 'application/octet-stream' || type === 'binary/octet-stream') return true
  if (/^video\/(mp4|webm|ogg)$/.test(type)) return true
  return false
}

async function fetchAudioBlob(url: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(url, { signal, credentials: 'omit' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const contentType = response.headers.get('content-type') ?? ''
  if (!validAudioType(contentType)) throw new Error('Not audio')
  const lengthHeader = response.headers.get('content-length')
  const declared = lengthHeader ? Number(lengthHeader) : NaN
  const blob = await response.blob()
  if (blob.size < 256) throw new Error('Empty audio response')
  if (blob.size > OFFLINE_MAX_BYTES) throw new Error('Too large')
  const encoded = response.headers.get('content-encoding')
  // Reject a partial/truncated body when the server declared a plain (uncompressed) length.
  if (!encoded && Number.isFinite(declared) && declared > 0 && Math.abs(declared - blob.size) > 4096) {
    throw new Error('Partial response')
  }
  if (blob.type && !validAudioType(blob.type)) throw new Error('Not audio')
  return blob
}

async function evictMetaEntry(entry: OfflineMeta): Promise<void> {
  try {
    await idbRequest('readwrite', (store) => store.delete(entry.trackId))
  } catch {
    /* the metadata entry is still removed below */
  }
}

async function putBlob(trackId: string, blob: Blob): Promise<void> {
  const record: BlobRecord = { trackId, blob }
  await idbRequest('readwrite', (store) => store.put(record))
}


export type CacheResult = { ok: true } | { ok: false; reason: string }

/** Cache one direct audio track. Manual caching ignores the auto-cache policy but keeps the cap. */
export async function cacheTrack(track: Track, manual = false): Promise<CacheResult> {
  if (!isCacheableTrack(track)) return { ok: false, reason: 'unsupported' }
  if (isTrackUnavailable(track)) return { ok: false, reason: 'unavailable' }
  if (!manual) {
    if (!isOfflineAutoCacheEnabled()) return { ok: false, reason: 'disabled' }
    if (!canAutoCache()) return { ok: false, reason: 'policy' }
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline' }
  if (isTrackCached(track)) return { ok: true }
  if (inflight.has(track.id)) return { ok: false, reason: 'busy' }
  inflight.add(track.id)
  try {
    const blob = await fetchAudioBlob(track.src)
    // Quota cap with LRU eviction (least recently played / oldest cached goes first).
    let metas = [...loadMeta()]
    let total = metas.reduce((sum, entry) => sum + entry.sizeBytes, 0)
    while (total + blob.size > OFFLINE_MAX_BYTES && metas.length > 0) {
      const oldest = metas.reduce((pick, entry) => {
        const a = entry.lastPlayedAt || entry.cachedAt
        const b = pick.lastPlayedAt || pick.cachedAt
        return a < b ? entry : pick
      }, metas[0])
      await evictMetaEntry(oldest)
      metas = metas.filter((entry) => entry.trackId !== oldest.trackId)
      total -= oldest.sizeBytes
    }
    if (blob.size > OFFLINE_MAX_BYTES) return { ok: false, reason: 'too_large' }
    await putBlob(track.id, blob)
    const now = Date.now()
    const song = songKeyOf(track)
    const filtered = metas.filter((entry) => entry.trackId !== track.id && entry.songKey !== song)
    filtered.push({
      trackId: track.id,
      songKey: song,
      url: track.src,
      sizeBytes: blob.size,
      cachedAt: now,
      lastPlayedAt: 0,
      title: track.title.slice(0, 400),
      artist: track.artist.slice(0, 400),
    })
    saveMeta(filtered)
    return { ok: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'failed'
    if (message === 'HTTP 410' || message === 'HTTP 404') {
      markTrackUnavailable(track)
      return { ok: false, reason: 'unavailable' }
    }
    return { ok: false, reason: message }
  } finally {
    inflight.delete(track.id)
  }
}

export async function removeCachedTrack(track: Pick<Track, 'id' | 'artist' | 'title'>): Promise<void> {
  const meta = findOfflineMeta(track)
  if (!meta) return
  if (activeBlob?.trackId === meta.trackId) releaseCachedUrl()
  await evictMetaEntry(meta)
  saveMeta(loadMeta().filter((entry) => entry.trackId !== meta.trackId))
}

export async function clearOfflineCache(): Promise<void> {
  releaseCachedUrl()
  try {
    await idbRequest('readwrite', (store) => store.clear())
  } catch {
    /* metadata is cleared regardless */
  }
  saveMeta([])
}

/** Cached tracks, most recently used first, for the bounded cache list in Settings. */
export function listCachedTracks(): OfflineMeta[] {
  return [...loadMeta()].sort((a, b) => (b.lastPlayedAt || b.cachedAt) - (a.lastPlayedAt || a.cachedAt))
}

/** Remove one cached track by its stored id (used by the Settings cache list). */
export async function removeCachedById(trackId: string): Promise<void> {
  const meta = loadMeta().find((entry) => entry.trackId === trackId)
  if (!meta) return
  if (activeBlob?.trackId === meta.trackId) releaseCachedUrl()
  await evictMetaEntry(meta)
  saveMeta(loadMeta().filter((entry) => entry.trackId !== meta.trackId))
}

/**
 * Return a playable object URL for a cached track (revoking the previous one), or null.
 * The metadata's lastPlayedAt is refreshed so LRU eviction protects recently played tracks.
 */
export async function acquireCachedUrl(track: Track, isStillCurrent?: () => boolean): Promise<string | null> {
  const meta = findOfflineMeta(track)
  if (!meta) return null
  if (activeBlob?.trackId === meta.trackId) return activeBlob.url
  try {
    const record = await idbRequest<BlobRecord | undefined>('readonly', (store) => store.get(meta.trackId))
    // A newer track took over while IndexedDB resolved: do not revoke its blob URL.
    if (isStillCurrent && !isStillCurrent()) return null
    const blob = record?.blob
    if (!blob || blob.size < 256) {
      await evictMetaEntry(meta)
      saveMeta(loadMeta().filter((entry) => entry.trackId !== meta.trackId))
      return null
    }
    if (activeBlob) releaseCachedUrl()
    const url = URL.createObjectURL(blob)
    activeBlob = { trackId: meta.trackId, url }
    const metas = loadMeta().map((entry) =>
      entry.trackId === meta.trackId ? { ...entry, lastPlayedAt: Date.now() } : entry,
    )
    metaCache = metas
    writeScopedRaw(META_KEY, JSON.stringify(metas))
    return url
  } catch {
    return null
  }
}

/**
 * Revoke the active cached object URL. Called on a track switch (force) and when a cached track is
 * removed. Unless forced, a blob URL that the player is still using is kept alive so that removing a
 * cached entry (or a page lifecycle event) can never cut off the track that is playing.
 */
export function releaseCachedUrl(force = false): void {
  if (!activeBlob) return
  if (!force && usePlayer.getState().current?.id === activeBlob.trackId) return
  try {
    URL.revokeObjectURL(activeBlob.url)
  } catch {
    /* already revoked */
  }
  activeBlob = null
}

/** Liked tracks + top-20 most-listened tracks, in a stable order, capped per run. */
function autoCacheCandidates(): Track[] {
  const library = useLibrary.getState().tracksById
  const likedAt = useLikes.getState().likedAt
  const stats = useStats.getState().tracks
  const current = usePlayer.getState().current
  const out: Track[] = []
  const seen = new Set<string>()
  const push = (track: Track | undefined | null) => {
    if (!track || seen.has(track.id)) return
    if (isTrackCached(track) || !isCacheableTrack(track)) return
    seen.add(track.id)
    out.push(track)
  }
  Object.entries(likedAt)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .forEach(([id]) => push(library[id]))
  Object.entries(stats)
    .sort((a, b) => b[1].plays - a[1].plays)
    .slice(0, 20)
    .forEach(([id]) => push(library[id]))
  push(current)
  return out
}

function scheduleAutoCache(delay = 6000): void {
  if (autoTimer) window.clearTimeout(autoTimer)
  autoTimer = window.setTimeout(() => {
    autoTimer = 0
    void runAutoCache()
  }, delay)
}

async function runAutoCache(): Promise<void> {
  if (autoRunning) return
  if (!isOfflineAutoCacheEnabled() || !canAutoCache()) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  autoRunning = true
  let cachedAny = false
  try {
    // Sequential, low priority: one request at a time, small pause between tracks.
    const candidates = autoCacheCandidates().slice(0, 14)
    for (const track of candidates) {
      if (!isOfflineAutoCacheEnabled() || !canAutoCache()) break
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break
      const result = await cacheTrack(track, false)
      if (!result.ok) break // pause on any error instead of a request storm
      cachedAny = true
      await new Promise<void>((resolve) => window.setTimeout(resolve, 300))
    }
  } finally {
    autoRunning = false
    if (autoRetryTimer) window.clearTimeout(autoRetryTimer)
    if (cachedAny) autoRetryTimer = window.setTimeout(() => { autoRetryTimer = 0; scheduleAutoCache(0) }, 20000)
  }
}

/** Wire the LRU metadata, blob URL cleanup and quiet smart auto-cache. Call once at startup. */
export function initOfflineCache(): void {
  if (initialised) return
  initialised = true
  loadMeta()
  loadSettings()
  const debounced = () => scheduleAutoCache(7000)
  useLikes.subscribe(debounced)
  useStats.subscribe(debounced)
  window.addEventListener('online', () => scheduleAutoCache(4000))
  scheduleAutoCache(5000)
}

onScopeChange(() => {
  releaseCachedUrl(true)
  closeDb()
  metaCache = null
  settingsCache = null
  emit()
})
