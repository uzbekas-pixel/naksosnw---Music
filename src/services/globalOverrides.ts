import { supabase } from '@/lib/supabase'
import { setGlobalTrackOverrides, type TrackOverride } from '@/services/trackOverrides'
import { useArtistOverrides, type ArtistOverride } from '@/store/artistOverrides'

/**
 * Shared artist / track overrides stored in Supabase (`artist_overrides`, `track_overrides`, and the
 * `catalog-images` storage bucket — see `supabase/schema.sql`). Every client reads them on start;
 * only a verified admin account can write them, which the database enforces with RLS.
 */

const IMAGE_BUCKET = 'catalog-images'

interface ArtistRow {
  artist_key: string
  display_name: string | null
  image_url: string | null
  bio: string | null
}

interface TrackRow {
  track_id: string
  title: string | null
  artist: string | null
  cover: string | null
}

function requireClient() {
  if (!supabase) throw new Error('Cloud is not configured')
  return supabase
}

function toArtist(row: ArtistRow): ArtistOverride {
  const out: ArtistOverride = {}
  if (row.display_name) out.displayName = row.display_name
  if (row.image_url) out.imageUrl = row.image_url
  if (row.bio) out.bio = row.bio
  return out
}

function toTrack(row: TrackRow): TrackOverride {
  const out: TrackOverride = {}
  if (row.title) out.title = row.title
  if (row.artist) out.artist = row.artist
  if (row.cover) out.cover = row.cover
  return out
}

export async function fetchArtistOverrides(): Promise<Record<string, ArtistOverride>> {
  const { data, error } = await requireClient()
    .from('artist_overrides')
    .select('artist_key, display_name, image_url, bio')
  if (error) throw error
  const out: Record<string, ArtistOverride> = {}
  for (const row of (data ?? []) as ArtistRow[]) out[row.artist_key] = toArtist(row)
  return out
}

export async function fetchTrackOverrides(): Promise<Record<string, TrackOverride>> {
  const { data, error } = await requireClient().from('track_overrides').select('track_id, title, artist, cover')
  if (error) throw error
  const out: Record<string, TrackOverride> = {}
  for (const row of (data ?? []) as TrackRow[]) out[row.track_id] = toTrack(row)
  return out
}

/** Upsert an artist override for everyone; an empty override deletes the row instead. */
export async function publishArtistOverride(key: string, override: ArtistOverride | null): Promise<void> {
  const client = requireClient()
  if (!override || (!override.displayName && !override.imageUrl && !override.bio)) {
    const { error } = await client.from('artist_overrides').delete().eq('artist_key', key)
    if (error) throw error
    return
  }
  const { error } = await client.from('artist_overrides').upsert({
    artist_key: key,
    display_name: override.displayName ?? null,
    image_url: override.imageUrl ?? null,
    bio: override.bio ?? null,
    updated_at: new Date().toISOString(),
  })
  if (error) throw error
}

/** Upsert a track override for everyone; an empty override deletes the row instead. */
export async function publishTrackOverride(id: string, override: TrackOverride | null): Promise<void> {
  const client = requireClient()
  if (!override || (!override.title && !override.artist && !override.cover)) {
    const { error } = await client.from('track_overrides').delete().eq('track_id', id)
    if (error) throw error
    return
  }
  const { error } = await client.from('track_overrides').upsert({
    track_id: id,
    title: override.title ?? null,
    artist: override.artist ?? null,
    cover: override.cover ?? null,
    updated_at: new Date().toISOString(),
  })
  if (error) throw error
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
  const path = `artists/${folderFor(key)}/${Date.now()}.jpg`
  const { error } = await client.storage
    .from(IMAGE_BUCKET)
    .upload(path, image, { contentType: image.type || 'image/jpeg', cacheControl: '31536000', upsert: false })
  if (error) throw error
  return client.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl
}

/** Pull the shared overrides once on start; failures keep the last cached copy. */
export function startGlobalOverrides(): void {
  if (!supabase) return
  void fetchArtistOverrides()
    .then((all) => useArtistOverrides.getState().setCloud(all))
    .catch((err) => console.warn('[overrides] could not load artist overrides', err))
  void fetchTrackOverrides()
    .then(setGlobalTrackOverrides)
    .catch((err) => console.warn('[overrides] could not load track overrides', err))
}
