import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { setGlobalTrackOverrides, type TrackOverride } from '@/services/trackOverrides'
import { useArtistOverrides, type ArtistOverride } from '@/store/artistOverrides'
import { useArtistCatalog, type ArtistCatalogEntry } from '@/store/artistCatalog'
import type { Track } from '@/data/types'
import { useAuth } from '@/store/auth'
import { useOverrideStatus } from '@/store/overrideStatus'

/**
 * Shared artist / track overrides stored in Supabase (`artist_overrides`, `track_overrides`, and the
 * `catalog-images` storage bucket — see `supabase/schema.sql`). Every client reads them on start;
 * only a verified admin account can write them, which the database enforces with RLS.
 */

const IMAGE_BUCKET = 'catalog-images'
const OVERRIDES_BROADCAST_EVENT = 'overrides-changed'

let syncChannel: RealtimeChannel | null = null
/** Bumped after every successful shared track write, so an older in-flight pull cannot undo it. */
let trackWriteSeq = 0
/** Bumped on every refresh, so only the newest pull result is applied. */
let refreshSeq = 0

interface ArtistRow {
  artist_key: string
  display_name: string | null
  image_url: string | null
  bio: string | null
  updated_at: string | number | null
}

interface TrackRow {
  track_key: string
  title: string | null
  artist: string | null
  artwork: string | null
  updated_at?: string | number | null
}

interface CatalogRow {
  artist_key: string
  tracks: unknown
  deleted: boolean | null
  updated_at?: string | number | null
}

/** Readable text for a Supabase / network error, including its PostgREST code and hint. */
export function formatOverrideError(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object') {
    const e = err as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown }
    const message = typeof e.message === 'string' ? e.message : ''
    const code = typeof e.code === 'string' ? ` (${e.code})` : ''
    const details = typeof e.details === 'string' && e.details ? ` — ${e.details}` : ''
    const hint = typeof e.hint === 'string' && e.hint ? ` Hint: ${e.hint}` : ''
    const text = `${message}${code}${details}${hint}`.trim()
    if (text) return text
  }
  return String(err)
}

function requireClient() {
  if (!supabase) throw new Error('Cloud is not configured')
  return supabase
}

function toMillis(value: string | number | null | undefined): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  // PostgREST may return a bigint as either a number or a numeric string.
  if (/^\d+$/.test(trimmed)) return Number(trimmed)
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

function toArtist(row: ArtistRow): ArtistOverride {
  const out: ArtistOverride = {}
  if (row.display_name) out.displayName = row.display_name
  if (row.image_url) out.imageUrl = row.image_url
  if (row.bio) out.bio = row.bio
  const updatedAt = toMillis(row.updated_at)
  if (updatedAt !== undefined) out.updatedAt = updatedAt
  return out
}

function toTrack(row: TrackRow): TrackOverride {
  const out: TrackOverride = {}
  if (row.title) out.title = row.title
  if (row.artist) out.artist = row.artist
  if (row.artwork) out.cover = row.artwork
  const updatedAt = toMillis(row.updated_at)
  if (updatedAt !== undefined) out.updatedAt = updatedAt
  return out
}

function isCatalogTrack(value: unknown): value is Track {
  if (!value || typeof value !== 'object') return false
  const t = value as Record<string, unknown>
  return (
    typeof t.id === 'string' && t.id.length > 0 &&
    typeof t.title === 'string' && t.title.length > 0 &&
    typeof t.artist === 'string' && t.artist.length > 0 &&
    typeof t.src === 'string' && t.src.length > 0
  )
}

function toCatalog(row: CatalogRow): ArtistCatalogEntry {
  const tracks = Array.isArray(row.tracks) ? row.tracks.filter(isCatalogTrack) : []
  const out: ArtistCatalogEntry = { tracks, deleted: Boolean(row.deleted) }
  const updatedAt = toMillis(row.updated_at)
  if (updatedAt !== undefined) out.updatedAt = updatedAt
  return out
}

/** Tell every other open client to pull the changed rows right away. */
function notifyGlobalOverridesChanged(): void {
  void syncChannel?.send({
    type: 'broadcast',
    event: OVERRIDES_BROADCAST_EVENT,
    payload: { at: Date.now() },
  })
}

export async function fetchArtistOverrides(): Promise<Record<string, ArtistOverride>> {
  const { data, error } = await requireClient()
    .from('artist_overrides')
    .select('artist_key, display_name, image_url, bio, updated_at')
  if (error) throw error
  const out: Record<string, ArtistOverride> = {}
  for (const row of (data ?? []) as ArtistRow[]) out[row.artist_key] = toArtist(row)
  return out
}

export async function fetchTrackOverrides(): Promise<Record<string, TrackOverride>> {
  const { data, error } = await requireClient()
    .from('track_overrides')
    .select('track_key, title, artist, artwork, updated_at')
  if (error) throw error
  const out: Record<string, TrackOverride> = {}
  for (const row of (data ?? []) as TrackRow[]) out[row.track_key] = toTrack(row)
  return out
}

/** Upsert an artist override for everyone; an empty override deletes the row instead. */
export async function fetchArtistCatalog(): Promise<Record<string, ArtistCatalogEntry>> {
  const { data, error } = await requireClient()
    .from('artist_catalog')
    .select('artist_key, tracks, deleted, updated_at')
  if (error) throw error
  const out: Record<string, ArtistCatalogEntry> = {}
  for (const row of (data ?? []) as CatalogRow[]) out[row.artist_key] = toCatalog(row)
  return out
}

/** Upsert one global artist catalog row (created tracks or a deletion tombstone). */
export async function publishArtistCatalogEntry(
  key: string,
  entry: ArtistCatalogEntry | null,
): Promise<void> {
  const client = requireClient()
  const tracks = entry && !entry.deleted ? entry.tracks.filter(isCatalogTrack) : []
  if (!key || !entry || (!entry.deleted && tracks.length === 0)) {
    const { error } = await client.from('artist_catalog').delete().eq('artist_key', key)
    if (error) {
      useOverrideStatus.getState().setError(`Artist catalog delete failed: ${formatOverrideError(error)}`)
      throw error
    }
    notifyGlobalOverridesChanged()
    return
  }
  const { error } = await client.from('artist_catalog').upsert(
    {
      artist_key: key,
      tracks,
      deleted: Boolean(entry.deleted),
      updated_at: entry.updatedAt ?? Date.now(),
    },
    { onConflict: 'artist_key' },
  )
  if (error) {
    useOverrideStatus.getState().setError(`Artist catalog save failed: ${formatOverrideError(error)}`)
    throw error
  }
  notifyGlobalOverridesChanged()
}

export async function publishArtistOverride(key: string, override: ArtistOverride | null): Promise<void> {
  const client = requireClient()
  if (!override || (!override.displayName && !override.imageUrl && !override.bio)) {
    const { error } = await client.from('artist_overrides').delete().eq('artist_key', key)
    if (error) {
      useOverrideStatus.getState().setError(`Artist override delete failed: ${formatOverrideError(error)}`)
      throw error
    }
    notifyGlobalOverridesChanged()
    return
  }
  const { error } = await client.from('artist_overrides').upsert(
    {
      artist_key: key,
      display_name: override.displayName ?? null,
      image_url: override.imageUrl ?? null,
      bio: override.bio ?? null,
      updated_at: Date.now(),
    },
    { onConflict: 'artist_key' },
  )
  if (error) {
    useOverrideStatus.getState().setError(`Artist override save failed: ${formatOverrideError(error)}`)
    throw error
  }
  notifyGlobalOverridesChanged()
}

/** Upsert a track override for everyone; an empty override deletes the row instead. */
export async function publishTrackOverride(id: string, override: TrackOverride | null): Promise<void> {
  const client = requireClient()
  if (!override || (!override.title && !override.artist && !override.cover)) {
    const { error } = await client.from('track_overrides').delete().eq('track_key', id)
    if (error) {
      useOverrideStatus.getState().setError(`Track override delete failed: ${formatOverrideError(error)}`)
      throw error
    }
    trackWriteSeq++
    notifyGlobalOverridesChanged()
    return
  }
  const { error } = await client.from('track_overrides').upsert(
    {
      track_key: id,
      title: override.title ?? null,
      artist: override.artist ?? null,
      artwork: override.cover ?? null,
      updated_at: Date.now(),
    },
    { onConflict: 'track_key' },
  )
  if (error) {
    useOverrideStatus.getState().setError(`Track override save failed: ${formatOverrideError(error)}`)
    throw error
  }
  trackWriteSeq++
  notifyGlobalOverridesChanged()
}

/** Short stable hash, so any artist name (Cyrillic, punctuation…) maps to a safe storage folder. */
function folderFor(key: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/**
 * Upload an artist photo and return its public URL. Every upload gets a new timestamped path, so a
 * replaced photo is a brand-new URL: no browser, CDN or service-worker cache can keep the old one.
 */
export async function uploadArtistAvatar(key: string, image: Blob): Promise<string> {
  const client = requireClient()
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const path = `artists/${folderFor(key)}/${unique}.jpg`
  const { error } = await client.storage
    .from(IMAGE_BUCKET)
    .upload(path, image, { contentType: image.type || 'image/jpeg', cacheControl: '31536000', upsert: false })
  if (error) throw error
  return client.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl
}

let started = false

/**
 * Pull the latest shared artist + track overrides. A failed load keeps the last cached copy and
 * records a readable error in `useOverrideStatus`, so the Admin Panel can show it.
 */
export async function refreshGlobalOverrides(): Promise<void> {
  if (!supabase) return
  const request = ++refreshSeq
  const writesAtStart = trackWriteSeq
  useOverrideStatus.getState().setLoading(true)
  const [artists, tracks, catalog] = await Promise.allSettled([
    fetchArtistOverrides(),
    fetchTrackOverrides(),
    fetchArtistCatalog(),
  ])
  const errors: string[] = []

  // A newer refresh started meanwhile: let that one publish its result and its loading/error state.
  if (request !== refreshSeq) return

  if (artists.status === 'fulfilled') {
    useArtistOverrides.getState().setCloud(artists.value)
  } else {
    console.warn('[overrides] could not load artist overrides', artists.reason)
    errors.push(`Artist overrides: ${formatOverrideError(artists.reason)}`)
  }

  if (tracks.status === 'fulfilled') {
    // The admin saved a track edit while this pull was in flight: the fetched rows are older than
    // that save, so ignore them instead of reverting the edit everywhere.
    if (writesAtStart === trackWriteSeq) setGlobalTrackOverrides(tracks.value)
  } else {
    console.warn('[overrides] could not load track overrides', tracks.reason)
    errors.push(`Track overrides: ${formatOverrideError(tracks.reason)}`)
  }

  if (catalog.status === 'fulfilled') {
    useArtistCatalog.getState().setCloud(catalog.value)
  } else {
    console.warn('[overrides] could not load artist catalog', catalog.reason)
    errors.push(`Artist catalog: ${formatOverrideError(catalog.reason)}`)
  }

  useOverrideStatus.getState().setLoading(false)
  useOverrideStatus.getState().setError(errors.length > 0 ? errors.join('\n') : null)
}

/**
 * Pull the shared overrides on start, and refresh them on sign-in / sign-out and whenever the app
 * returns to the foreground — so edits published by the admin show up for every user promptly.
 */
export function startGlobalOverrides(): void {
  if (started || !supabase) return
  started = true
  const client = supabase
  void refreshGlobalOverrides()
  useAuth.subscribe((state, prev) => {
    if (state.userId !== prev.userId) refreshGlobalOverrides()
  })
  const onResume = () => {
    if (document.visibilityState === 'visible') refreshGlobalOverrides()
  }
  document.addEventListener('visibilitychange', onResume)
  window.addEventListener('focus', onResume)
  // Live updates: table changes and a broadcast signal from the saving client both refresh every
  // open client immediately. The broadcast works even if the table is not in the Realtime
  // publication, and the postgres listener stays as a second path for dashboard-side edits.
  syncChannel = client
    .channel('global-overrides-sync', { config: { broadcast: { self: false } } })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'artist_overrides' },
      () => void refreshGlobalOverrides(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'artist_catalog' },
      () => void refreshGlobalOverrides(),
    )
    .on(
      'broadcast',
      { event: OVERRIDES_BROADCAST_EVENT },
      () => void refreshGlobalOverrides(),
    )
    .subscribe()
}
